// Package goodvat records transactions directly. Do not enable parallel payment imports.
package goodvat

import (
	"context"
	"encoding/json"
	"net/url"
	"regexp"
	"strings"
	"time"

	w "github.com/cognos-io/chat.cognos.io/backend/internal/billingwire"
)

const Base = "https://api.goodvat.com/v1"

type Client struct {
	w.Client
	Test    bool
	MockURL string
}

type Address struct {
	Country string `json:"country"`
	Region  string `json:"region,omitempty"`
	Postal  string `json:"postalCode,omitempty"`
	City    string `json:"city,omitempty"`
	Street  string `json:"line1,omitempty"`
}

type Buyer struct {
	Name   string   `json:"name,omitempty"`
	Type   string   `json:"type"`
	TaxIDs []string `json:"taxIds,omitempty"`
}

type Money struct {
	Currency string      `json:"currency"`
	Value    json.Number `json:"value"`
}

func EUR(n int64) Money { return Money{"EUR", json.Number(w.Decimal(n))} }
func (m Money) Cents() (int64, error) {
	if !strings.EqualFold(m.Currency, "EUR") || m.Value == "" {
		return 0, w.ErrProvider
	}
	return w.Cents(string(m.Value))
}

type Line struct {
	ID       string `json:"id"`
	Category string `json:"productCategory"`
	Amount   Money  `json:"amount"`
	Behavior string `json:"taxBehavior"`
}

type Cart struct {
	To       Address `json:"to"`
	Customer Buyer   `json:"customer"`
	Items    []Line  `json:"invoiceLineItems"`
}

type RatedLine struct {
	ID, ZeroTaxReason             string
	TaxAmount, TotalAmountWithTax Money
}

type Quote struct {
	ID                                    string
	InvoiceSubtotal, TotalTax, GrandTotal Money
	LineItems                             []RatedLine
	Warnings                              []json.RawMessage
}

func (c Client) Calculate(ctx context.Context, cart Cart) (Quote, error) {
	var q Quote
	cart.Customer.Name = ""
	if c.Call(ctx, "/tax/calculate?simulateActiveRegistration=false", "", cart, &q) != nil || len(q.LineItems) != len(cart.Items) || len(q.Warnings) > 0 {
		return Quote{}, w.ErrProvider
	}
	var net, tax int64
	for i, item := range cart.Items {
		line := q.LineItems[i]
		amount, e1 := item.Amount.Cents()
		vat, e2 := line.TaxAmount.Cents()
		total, e3 := line.TotalAmountWithTax.Cents()
		if e1 != nil || e2 != nil || e3 != nil || amount <= 0 || amount > 1000000000 || vat > amount || total != amount+vat || item.ID != line.ID {
			return Quote{}, w.ErrProvider
		}
		if vat == 0 {
			switch line.ZeroTaxReason {
			case "REVERSE_CHARGE":
				if len(cart.Customer.TaxIDs) == 0 {
					return Quote{}, w.ErrProvider
				}
			case "EXEMPT", "NOT_SUBJECT_TO_TAX", "ZERO_RATED", "OUTSIDE_TAX_AREA", "TAX_HOLIDAY":
			case "":
				if amount >= 100 {
					return Quote{}, w.ErrProvider
				}
			default:
				return Quote{}, w.ErrProvider
			}
		}
		net += amount
		tax += vat
	}
	if !matches(q.InvoiceSubtotal, net) || !matches(q.TotalTax, tax) || !matches(q.GrandTotal, net+tax) {
		return Quote{}, w.ErrProvider
	}
	return q, nil
}

func matches(m Money, want int64) bool { n, err := m.Cents(); return err == nil && n == want }

type Document struct {
	ID, Number, Kind, PDF, TransactionID string
	NetAmount, TaxAmount, TotalAmount    Money
	TestMode                             bool
}

type Refund struct {
	ExternalID string
	Amount     Money
}

type Sale struct {
	ID, ExternalID, Currency  string
	TestMode                  bool
	Subtotal, TotalTax, Total Money
	Documents                 []Document
	Refunds                   []Refund
}

var idPattern = regexp.MustCompile("^[A-Za-z0-9_-]+$")

func (c Client) Record(ctx context.Context, ref, payment string, paid time.Time, cart Cart, q Quote) (Sale, error) {
	var s Sale
	body := map[string]any{"externalId": ref, "transactedAt": paid, "to": cart.To, "billingAddress": cart.To, "customer": cart.Customer, "lineItems": cart.Items,
		"payments": []any{map[string]any{"id": payment, "method": "CREDIT_CARD", "amount": q.GrandTotal, "paidAt": paid}}}
	if c.Call(ctx, "/transactions", ref, body, &s) != nil || !c.valid(s, ref) {
		return Sale{}, w.ErrProvider
	}
	net, _ := q.InvoiceSubtotal.Cents()
	tax, _ := q.TotalTax.Cents()
	if len(s.Refunds) == 0 && (!matches(s.Subtotal, net) || !matches(s.TotalTax, tax) || !matches(s.Total, net+tax)) {
		return Sale{}, w.ErrProvider
	}
	return s, nil
}

// Lookup reads the current revision, including refunds accepted before a
// lost response. Never use an unverified sale to issue a credit.
func (c Client) Lookup(ctx context.Context, ref, sale string) (Sale, error) {
	var s Sale
	if !idPattern.MatchString(sale) || c.Call(ctx, "/transactions/"+sale, "", nil, &s) != nil || s.ID != sale || !c.valid(s, ref) {
		return Sale{}, w.ErrProvider
	}
	return s, nil
}

func (c Client) Credit(ctx context.Context, ref, sale, refund string, cents int64) (Sale, error) {
	var s Sale
	if !idPattern.MatchString(sale) || cents <= 0 || c.Call(ctx, "/transactions/"+sale+"/refunds", refund, map[string]any{"externalId": refund, "amount": EUR(cents)}, &s) != nil || !c.valid(s, ref) || s.ID != sale {
		return Sale{}, w.ErrProvider
	}
	for _, r := range s.Refunds {
		if r.ExternalID == refund && matches(r.Amount, cents) {
			return s, nil
		}
	}
	return Sale{}, w.ErrProvider
}

func (c Client) valid(s Sale, ref string) bool {
	return s.ExternalID == ref && s.TestMode == c.Test && idPattern.MatchString(s.ID) && strings.EqualFold(s.Currency, "EUR")
}

func (c Client) DocumentURL(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.User != nil {
		return false
	}
	if c.MockURL != "" {
		return u.Scheme+"://"+u.Host == c.MockURL
	}
	return u.Scheme == "https" && u.Host == "api.goodvat.com" && strings.HasPrefix(u.Path, "/documents/")
}
