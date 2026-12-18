package billing

import (
	"encoding/csv"
	"errors"
	"io"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	w "github.com/cognos-io/chat.cognos.io/backend/internal/billingwire"
)

// VerifySettlement checks one English Mollie CSV against verified payments,
// refunds and the bank deposit. Unknown movements need manual reconciliation.
// Never echo CSV records or payment IDs, even on a parse error.
func VerifySettlement(app core.App, source io.Reader, expected int64) error {
	reader := csv.NewReader(source)
	header, err := reader.Read()
	if err != nil {
		return ErrReview
	}
	columns := map[string]int{}
	for i, name := range header {
		name = strings.TrimPrefix(name, "\ufeff")
		if _, duplicate := columns[name]; duplicate {
			return ErrReview
		}
		columns[name] = i
	}
	for _, key := range []string{"Payment method", "Currency", "Amount", "Status", "ID", "Description", "Settlement currency", "Settlement amount", "Settlement reference"} {
		if _, ok := columns[key]; !ok {
			return ErrReview
		}
	}
	seen := map[string]bool{}
	var net int64
	var batch string
	for rows := 0; rows < 100000; rows++ {
		line, err := reader.Read()
		if errors.Is(err, io.EOF) {
			if len(seen) == 0 || net != expected || expected < 0 {
				return ErrReview
			}
			return nil
		}
		if err != nil {
			return ErrReview
		}
		get := func(key string) string { return line[columns[key]] }
		if rows == 0 {
			batch = get("Settlement reference")
		}
		if batch == "" || batch != get("Settlement reference") || get("Currency") != "EUR" || get("Settlement currency") != "EUR" {
			return ErrReview
		}
		id, method := get("ID"), get("Payment method")
		amount := get("Settlement amount")
		cents, err := w.Cents(strings.TrimPrefix(amount, "-"))
		if err != nil || cents <= 0 || cents > 10000000000 || get("Amount") != amount {
			return ErrReview
		}
		negative := strings.HasPrefix(amount, "-")
		var query string
		switch {
		case method == "creditcard" && get("Status") == "paidout" && !negative && strings.HasPrefix(id, "tr_"):
			query = `SELECT json_extract(quote,'$.Gross') FROM billing_orders WHERE state='paid' AND payment={:id} AND disputed=0 AND documents!='[]'`
		case method == "refund" && negative && strings.HasPrefix(id, "re_"):
			query = `SELECT r.cents FROM billing_refunds r JOIN billing_orders o ON r.payment=o.payment WHERE r.id={:id} AND o.disputed=0 AND o.refunded=o.reported_refund AND o.refunded>=r.cents`
		case method == "" && negative && get("Status") == "" && strings.HasPrefix(get("Description"), "Withheld fees "):
			net -= cents
			continue
		default:
			return ErrReview
		}
		var stored int64
		if seen[id] || app.DB().NewQuery(query).Bind(dbx.Params{"id": id}).Row(&stored) != nil || stored != cents {
			return ErrReview
		}
		seen[id] = true
		if negative {
			net -= cents
		} else {
			net += cents
		}
	}
	return ErrReview
}
