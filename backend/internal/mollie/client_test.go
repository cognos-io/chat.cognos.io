package mollie

import "testing"

func TestPaymentConfirmation(t *testing.T) {
	payment := Payment{ID: "tr_test", Mode: "test", CustomerID: "cst_test", Method: "creditcard", SequenceType: "first", Amount: EUR(3451), Status: "paid"}
	payment.Metadata.Reference = "order1"
	match := func(p Payment, mandate string) bool { return p.Matches("test", "cst_test", "order1", mandate, 3451) }
	if !match(payment, "") {
		t.Fatal("valid hosted payment rejected")
	}
	for name, change := range map[string]func(*Payment){
		"customer":  func(p *Payment) { p.CustomerID = "cst_other" },
		"currency":  func(p *Payment) { p.Amount.Currency = "CHF" },
		"amount":    func(p *Payment) { p.Amount = EUR(3450) },
		"reference": func(p *Payment) { p.Metadata.Reference = "order2" },
		"mode":      func(p *Payment) { p.Mode = "live" },
		"method":    func(p *Payment) { p.Method = "paypal" },
	} {
		t.Run(name, func(t *testing.T) {
			v := payment
			change(&v)
			if match(v, "") {
				t.Fatal("payment mismatch accepted")
			}
		})
	}
	payment.SequenceType = "recurring"
	payment.MandateID = "mdt_1"
	if match(payment, "") || match(payment, "mdt_2") || !match(payment, "mdt_1") {
		t.Fatal("incorrect mandate binding")
	}
}
