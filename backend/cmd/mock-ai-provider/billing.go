package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/cognos-io/chat.cognos.io/backend/internal/goodvat"
	"github.com/cognos-io/chat.cognos.io/backend/internal/mollie"
)

// This fixture has no upstream connections. The 19% rate is synthetic in
// every country. A browser test explicitly sends the provider notification.
func registerBillingMock(mux *http.ServeMux) {
	var mu sync.Mutex
	type payment struct {
		Pay      mollie.Payment
		Redirect string
		Refunds  []mollie.Refund
	}
	payments := map[string]*payment{}
	sales := map[string]goodvat.Sale{}
	mux.HandleFunc("POST /mollie/customers", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 201, map[string]string{"id": "cst_" + r.Header.Get("Idempotency-Key"), "mode": "test"})
	})
	mux.HandleFunc("GET /mollie/customers/{customer}/mandates/{id}", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, map[string]string{"id": r.PathValue("id"), "mode": "test", "method": "creditcard", "status": "valid"})
	})
	mux.HandleFunc("POST /mollie/payments", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		var input struct {
			mollie.Payment
			RedirectURL string
		}
		if json.NewDecoder(r.Body).Decode(&input) != nil || input.Amount.Currency != "EUR" {
			w.WriteHeader(400)
			return
		}
		id := "tr_" + r.Header.Get("Idempotency-Key")
		if payments[id] == nil {
			p := input.Payment
			p.Status = "open"
			p.Mode = "test"
			p.ID = id
			p.Method = "creditcard"
			if p.SequenceType == "recurring" {
				p.Status = "paid"
				p.PaidAt = time.Now().UTC().Format(time.RFC3339)
			} else {
				p.Links.Checkout.Href = "http://" + r.Host + "/pay/" + id
			}
			payments[id] = &payment{Pay: p, Redirect: input.RedirectURL}
		}
		writeJSON(w, 201, payments[id].Pay)
	})
	mux.HandleFunc("GET /mollie/payments/{id}", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		v := payments[r.PathValue("id")]
		if v == nil {
			w.WriteHeader(404)
			return
		}
		writeJSON(w, 200, v.Pay)
	})
	mux.HandleFunc("GET /mollie/payments/{id}/refunds", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		v := payments[r.PathValue("id")]
		if v == nil {
			w.WriteHeader(404)
			return
		}
		writeJSON(w, 200, map[string]any{"_embedded": map[string]any{"refunds": v.Refunds}})
	})
	mux.HandleFunc("POST /pay/{id}/refund", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		v := payments[r.PathValue("id")]
		if v == nil || v.Pay.Status != "paid" {
			w.WriteHeader(404)
			return
		}
		v.Pay.AmountRefunded = mollie.EUR(100)
		v.Refunds = []mollie.Refund{{ID: "re_" + v.Pay.ID, PaymentID: v.Pay.ID, Status: "refunded", Amount: v.Pay.AmountRefunded}}
		w.WriteHeader(204)
	})
	mux.HandleFunc("GET /pay/{id}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		fmt.Fprint(w, `<h1>Local checkout simulation</h1><form method="post"><button>Pay with test card</button><button name="result" value="failed">Decline</button></form>`)
	})
	mux.HandleFunc("POST /pay/{id}", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		v := payments[r.PathValue("id")]
		if v == nil {
			w.WriteHeader(404)
			return
		}
		u, err := url.Parse(v.Redirect)
		if err != nil || !isE2ERedirectHost(u.Hostname()) || u.Scheme != "http" && u.Scheme != "https" {
			w.WriteHeader(400)
			return
		}
		if v.Pay.Status == "open" {
			v.Pay.Status = "paid"
			v.Pay.PaidAt = time.Now().UTC().Format(time.RFC3339)
			v.Pay.MandateID = "mdt_" + v.Pay.ID
			if r.FormValue("result") == "failed" {
				v.Pay.Status = "failed"
			}
		}
		http.Redirect(w, r, v.Redirect, 303)
	})
	mux.HandleFunc("POST /goodvat/tax/calculate", func(w http.ResponseWriter, r *http.Request) {
		var cart goodvat.Cart
		if json.NewDecoder(r.Body).Decode(&cart) != nil || cart.To.Country == "BAD" {
			w.WriteHeader(422)
			return
		}
		q := goodvat.Quote{ID: "test"}
		var net, tax int64
		for _, line := range cart.Items {
			n, err := line.Amount.Cents()
			if err != nil {
				w.WriteHeader(400)
				return
			}
			t := (n*19 + 50) / 100
			net += n
			tax += t
			q.LineItems = append(q.LineItems, goodvat.RatedLine{ID: line.ID, TaxAmount: goodvat.EUR(t), TotalAmountWithTax: goodvat.EUR(n + t)})
		}
		q.InvoiceSubtotal = goodvat.EUR(net)
		q.TotalTax = goodvat.EUR(tax)
		q.GrandTotal = goodvat.EUR(net + tax)
		writeJSON(w, 200, q)
	})
	mux.HandleFunc("POST /goodvat/transactions", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		var data struct {
			ExternalID string
			LineItems  []goodvat.Line
			Payments   []struct{ Amount goodvat.Money }
		}
		if json.NewDecoder(r.Body).Decode(&data) != nil || len(data.Payments) != 1 {
			w.WriteHeader(422)
			return
		}
		id := data.ExternalID
		if _, ok := sales[id]; !ok {
			var net int64
			for _, l := range data.LineItems {
				n, _ := l.Amount.Cents()
				net += n
			}
			gross, _ := data.Payments[0].Amount.Cents()
			doc := goodvat.Document{ID: "inv_" + id, Number: fmt.Sprintf("TEST-%d", len(sales)+1), Kind: "INVOICE", PDF: "http://" + r.Host + "/documents/" + id, NetAmount: goodvat.EUR(net), TaxAmount: goodvat.EUR(gross - net), TotalAmount: goodvat.EUR(gross), TransactionID: id, TestMode: true}
			sales[id] = goodvat.Sale{ID: id, ExternalID: id, TestMode: true, Currency: "eur", Subtotal: doc.NetAmount, TotalTax: doc.TaxAmount, Total: doc.TotalAmount, Documents: []goodvat.Document{doc}}
		}
		writeJSON(w, 201, sales[id])
	})
	mux.HandleFunc("POST /goodvat/transactions/{id}/refunds", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		var refund struct {
			ExternalID string
			Amount     goodvat.Money
		}
		s, ok := sales[r.PathValue("id")]
		if !ok || json.NewDecoder(r.Body).Decode(&refund) != nil {
			w.WriteHeader(422)
			return
		}
		if len(s.Refunds) == 0 {
			s.Refunds = append(s.Refunds, refund)
			doc := s.Documents[0]
			doc.Kind = "CREDIT_NOTE"
			doc.Number = "CN-" + doc.Number
			doc.ID = "cn_" + s.ID
			doc.TotalAmount = refund.Amount
			doc.PDF += "?credit=1"
			s.Documents = append(s.Documents, doc)
			sales[s.ID] = s
		}
		writeJSON(w, 200, s)
	})
	mux.HandleFunc("GET /documents/{id}", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		s, ok := sales[r.PathValue("id")]
		if !ok {
			w.WriteHeader(404)
			return
		}
		doc := s.Documents[0]
		if r.URL.Query().Get("credit") == "1" && len(s.Documents) > 1 {
			doc = s.Documents[1]
		}
		fmt.Fprintf(w, "Local %s %s EUR %s", doc.Kind, doc.Number, strings.TrimSpace(doc.TotalAmount.Value.String()))
	})
}
