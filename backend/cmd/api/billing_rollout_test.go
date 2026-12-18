package main

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/cognos-io/chat.cognos.io/backend/internal/billing"
)

func TestPrepaidExcessRecovery(t *testing.T) {
	app := setupTestApp(t)
	defer app.Cleanup()
	today := time.Now().UTC()
	due := time.Date(today.Year(), today.Month(), 1, 0, 0, 0, 0, time.UTC)
	subject := "account:" + testUserID
	updateUserBilling(t, app, testUserID, map[string]any{"plan_type": "pro"})
	insertContract(t, app, subject, billing.Terms{Plan: "pro", Interval: "annual", Seats: 1}, due.AddDate(0, -2, 0), due, due.AddDate(0, 10, 0))
	seedUsageRow(t, app, "usedirectann001", testUserID, "model", 2300, due.Add(-time.Hour).Format("2006-01-02 15:04:05.000Z"))
	if _, err := app.DB().NewQuery("UPDATE balance_transactions SET plan_type='pro' WHERE id='usedirectann001'").Execute(); err != nil {
		t.Fatal(err)
	}
	p := recoveryForLines(t, app, today, []int64{800}, nil)
	for range 2 {
		if err := p.Run(); err != nil {
			t.Fatal(err)
		}
	}
	h, err := p.History(subject)
	if err != nil || h.Outstanding != 800 || h.Reset != due.AddDate(0, 1, 0).Unix() || !billing.OpenObligations(app, subject) {
		t.Fatalf("unpaid excess reset=%d outstanding=%d err=%v", h.Reset, h.Outstanding, err)
	}
	state, err := billing.NewPocketBaseRepo(app).StateForUser(testUserID)
	if err != nil || state.PastDue {
		t.Fatal("prepaid access blocked")
	}
	reserve := func(n int64, allow bool) {
		t.Helper()
		hold, denied, err := billing.Reserve(app, billing.UserSubject(testUserID), n)
		if err != nil || (denied == nil) != allow || (hold != nil) != allow {
			t.Fatalf("reservation %d denied=%v err=%v", n, denied, err)
		}
		hold.Release()
	}
	reserve(1500*billing.MicroRappenPerRappen, true)
	reserve(1500*billing.MicroRappenPerRappen+1, false)
	reserve(0, false)
	if err := p.Cancel(subject, true); err != nil {
		t.Fatal(err)
	}
	if _, err := p.Recover(t.Context(), subject, false); err != nil {
		t.Fatal(err)
	}
	reserve(0, false)
	if _, err := p.Recover(t.Context(), subject, false); err == nil {
		t.Fatal("parallel recovery")
	}
	if err := p.Reconcile(t.Context(), "tr_recovery"); err != nil {
		t.Fatal(err)
	}
	h, err = p.History(subject)
	if err != nil || !h.Cancel || h.Outstanding != 0 || h.Reset != due.AddDate(0, 1, 0).Unix() {
		t.Fatal("recovery lost cancellation or shifted period")
	}
	reserve(0, true)
}

func TestUsageNotifications(t *testing.T) {
	app := setupTestApp(t)
	defer app.Cleanup()
	now := time.Now().UTC()
	due := time.Date(now.Year(), now.Month()+1, 1, 0, 0, 0, 0, time.UTC)
	subject := "account:" + testUserID
	insertContract(t, app, subject, billing.Terms{Plan: "pro", Interval: "monthly", Seats: 1}, due.AddDate(0, -1, 0), due, due)
	repo := billing.NewPocketBaseRepo(app)
	for i, cost := range []int64{1199, 1, 300, 10} {
		hold, denied, err := billing.Reserve(app, billing.UserSubject(testUserID), cost*billing.MicroRappenPerRappen)
		if err != nil || denied != nil || hold == nil {
			t.Fatalf("reserve %v %v", denied, err)
		}
		if err := repo.RecordUsage(billing.UsageRecord{Hold: hold, Type: "usage", UserID: testUserID, PlanType: "pro", ModelID: "model", EventID: fmt.Sprintf("event-notice-%d", i), UserCostMicroRappen: cost * billing.MicroRappenPerRappen, FXRateUSDEUR: 0.92}); err != nil {
			t.Fatal(err)
		}
		var count int
		if err := app.DB().NewQuery("SELECT count(*) FROM billing_notices WHERE kind LIKE 'usage%'").Row(&count); err != nil || count != min(i, 2) {
			t.Fatalf("step %d alerts=%d err=%v", i, count, err)
		}
	}
}

func TestBillingNoticeDelivery(t *testing.T) {
	app := setupTestApp(t)
	defer app.Cleanup()
	app.Settings().SMTP.Enabled = true
	user, err := app.FindRecordById("users", testUserID)
	if err != nil {
		t.Fatal(err)
	}
	user.SetVerified(true)
	user.Set("preferred_language", "de")
	if err := app.Save(user); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	subject := "account:" + testUserID
	insertContract(t, app, subject, billing.Terms{Plan: "pro", Interval: "annual", Seats: 1}, now, now.AddDate(0, 1, 0), now.AddDate(1, 0, 0))
	if _, err := app.DB().NewQuery("UPDATE billing_contracts SET mode='test'").Execute(); err != nil {
		t.Fatal(err)
	}
	if _, err := app.DB().NewQuery("INSERT INTO billing_notices(subject,kind,source,created) SELECT subject,'usage80',due,0 FROM billing_contracts").Execute(); err != nil {
		t.Fatal(err)
	}
	p, err := billing.NewPayments(app, billing.PaymentConfig{Mode: "test", PublicURL: "https://app.example.org", MollieKey: "test_fixture", GoodVatKey: "gv_test_fixture"})
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := p.Notify("ops@example.org"); err != nil {
			t.Fatal(err)
		}
	}
	msg := app.TestMailer.LastMessage()
	if app.TestMailer.TotalSend() != 1 || len(msg.To) != 1 || msg.To[0].Address != user.Email() || !strings.Contains(msg.Subject, "80 %") || !strings.Contains(msg.Text, "80 %") || !strings.Contains(msg.Text, "https://app.example.org/account/billing") {
		t.Fatal("wrong billing notice, recipient, language, subject or count")
	}
	for range 2 {
		if err := p.Reconcile(t.Context(), "tr_unknown"); err != nil {
			t.Fatal(err)
		}
		if err := p.Notify("ops@example.org"); err != nil {
			t.Fatal(err)
		}
	}
	if app.TestMailer.TotalSend() != 1 {
		t.Fatal("unknown callbacks triggered operator mail")
	}
	if _, err := app.DB().NewQuery("INSERT INTO billing_monitor(mode,completed,unmatched) VALUES('test',unixepoch(),unixepoch())").Execute(); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := p.Notify("ops@example.org"); err != nil {
			t.Fatal(err)
		}
	}
	msg = app.TestMailer.LastMessage()
	if app.TestMailer.TotalSend() != 2 || msg.To[0].Address != "ops@example.org" || strings.Contains(msg.Text, "tr_unknown") {
		t.Fatal("verified mismatches must produce one redacted operator alert")
	}
}

func TestBillingSettlement(t *testing.T) {
	app := setupTestApp(t)
	defer app.Cleanup()
	for _, q := range []string{
		"INSERT INTO billing_contracts(subject,mode) VALUES('account:a','test')",
		`INSERT INTO billing_orders(id,subject,kind,state,created,revision,quote,payment,documents,refunded,reported_refund) VALUES('order','account:a','first','paid',1,1,'{"Gross":2900}','tr_one','[{}]',100,100)`,
		"INSERT INTO billing_refunds VALUES('re_one','tr_one',100)",
	} {
		if _, err := app.DB().NewQuery(q).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	const header = "Payment method,Currency,Amount,Status,ID,Description,Settlement currency,Settlement amount,Settlement reference\n"
	const paid = "creditcard,EUR,29.00,paidout,tr_one,,EUR,29.00,batch\n"
	const refund = "refund,EUR,-1.00,,re_one,,EUR,-1.00,batch\n"
	const cost = ",EUR,-0.60,,,Withheld fees test,EUR,-0.60,batch\n"
	for _, tc := range []struct {
		rows string
		net  int64
		ok   bool
	}{
		{paid + refund + cost, 2740, true}, {paid + refund + cost, 2800, false}, {paid + paid, 5800, false}, {paid + strings.Replace(refund, "re_one", "re_other", 1), 2800, false}, {strings.ReplaceAll(paid, "EUR", "CHF"), 2900, false}, {strings.ReplaceAll(paid, "29.00", "39.00"), 3900, false}, {paid + strings.Replace(cost, "batch", "other", 1), 2840, false}, {"", 0, false},
	} {
		if err := billing.VerifySettlement(app, strings.NewReader(header+tc.rows), tc.net); (err == nil) != tc.ok {
			t.Errorf("settlement expected %d accepted=%t err=%v", tc.net, tc.ok, err)
		}
	}
}

func TestExpiredPrepaidExcess(t *testing.T) {
	app := setupTestApp(t)
	defer app.Cleanup()
	now := time.Now().UTC()
	renewal := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	subject := "account:" + testUserID
	updateUserBilling(t, app, testUserID, map[string]any{"plan_type": "pro"})
	insertContract(t, app, subject, billing.Terms{Plan: "pro", Interval: "annual", Seats: 1}, renewal.AddDate(-1, 0, 0), renewal.AddDate(0, -1, 0), renewal)
	if _, err := app.DB().NewQuery(`INSERT INTO billing_orders(id,subject,kind,state,created,period,revision,quote) SELECT 'due',subject,'cycle','debt',1,due,0,'{"Gross":800}' FROM billing_contracts`).Execute(); err != nil {
		t.Fatal(err)
	}
	p := reviewPayments(t, app, func(w http.ResponseWriter, _ *http.Request) { t.Error("retry without approval"); w.WriteHeader(400) })
	if err := p.Run(); err != nil {
		t.Fatal(err)
	}
	state, err := billing.NewPocketBaseRepo(app).StateForUser(testUserID)
	if err != nil || !state.PastDue {
		t.Fatal("overdue prepaid access survived term end")
	}
}

func TestTaxFailureKeepsDuePeriod(t *testing.T) {
	app := setupTestApp(t)
	defer app.Cleanup()
	now := time.Now().UTC()
	due := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	subject := "account:" + testUserID
	insertContract(t, app, subject, billing.Terms{Plan: "pro", Interval: "monthly", Seats: 1}, due.AddDate(0, -1, 0), due, due)
	p := reviewPayments(t, app, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/goodvat/tax/calculate" {
			t.Error("debit without tax")
		}
		w.WriteHeader(http.StatusServiceUnavailable)
	})
	if p.Run() == nil {
		t.Fatal("failed quote ignored")
	}
	h, err := p.History(subject)
	if err != nil || h.Reset != due.Unix() || h.Outstanding != 0 || h.Pending {
		t.Fatal("quote failure mutated billing")
	}
	p = recoveryForLines(t, app, now, []int64{3900}, nil)
	if err := p.Run(); err != nil {
		t.Fatal(err)
	}
	h, err = p.History(subject)
	if err != nil || h.Outstanding != 3900 {
		t.Fatal("quote retry did not resume billing")
	}
}

func TestPaidYearAfterTwelveCloses(t *testing.T) {
	app := setupTestApp(t)
	defer app.Cleanup()
	now := time.Now().UTC()
	renewal := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	start := renewal.AddDate(-1, 0, 0)
	s := "account:" + testUserID
	insertContract(t, app, s, billing.Terms{Plan: "pro", Interval: "annual", Seats: 1}, start, start.AddDate(0, 1, 0), renewal)
	seedUsageRow(t, app, "usageannual0012", testUserID, "model", 2300, renewal.Add(-time.Hour).Format("2006-01-02 15:04:05.000Z"))
	if _, err := app.DB().NewQuery("UPDATE balance_transactions SET plan_type='pro' WHERE id='usageannual0012'").Execute(); err != nil {
		t.Fatal(err)
	}
	p := recoveryForLines(t, app, now, []int64{39000, 800}, nil)
	for range 12 {
		if err := p.Run(); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := p.Recover(t.Context(), s, false); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := p.Reconcile(t.Context(), "tr_recovery"); err != nil {
			t.Fatal(err)
		}
	}
	h, err := p.History(s)
	if err != nil || h.Outstanding != 0 || h.Reset != renewal.AddDate(0, 1, 0).Unix() || h.Renewal != renewal.AddDate(1, 0, 0).Unix() || len(h.Invoices) != 1 {
		t.Fatal("renewal must charge once and retain both anchors", err)
	}
}

func TestClosedPayerNotices(t *testing.T) {
	app := setupTestApp(t)
	defer app.Cleanup()
	app.Settings().SMTP.Enabled = true
	seedOrganisation(t, app, "orgnotice000001", "Closed", "test1@example.com")
	user, err := app.FindRecordById("users", testUserID)
	if err != nil {
		t.Fatal(err)
	}
	user.SetVerified(true)
	if err := app.Save(user); err != nil {
		t.Fatal(err)
	}
	for _, query := range []string{
		"UPDATE organisations SET dissolved_at='2026-01-01 00:00:00.000Z' WHERE id='orgnotice000001'",
		"INSERT INTO billing_contracts(subject,mode) VALUES ('account:deleted','test'),('org:removed','test'),('org:orgnotice000001','test')",
		"INSERT INTO billing_notices(subject,kind,source,created,attempts,next) SELECT subject,'paid','final',1,3,4102444800 FROM billing_contracts",
		"INSERT INTO billing_notices(subject,kind,source,created) SELECT subject,'recovered','due',2 FROM billing_contracts",
	} {
		if _, err := app.DB().NewQuery(query).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	p, err := billing.NewPayments(app, billing.PaymentConfig{Mode: "test", PublicURL: "https://app.example.org", MollieKey: "test_fixture", GoodVatKey: "gv_test_fixture"})
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := p.Notify("ops@example.org"); err != nil {
			t.Fatal(err)
		}
	}
	var pending int
	if err := app.DB().NewQuery("SELECT COUNT(*) FROM billing_notices WHERE sent=0 OR kind='attention'").Row(&pending); err != nil || pending != 0 || app.TestMailer.TotalSend() != 0 {
		t.Fatalf("closed payers left %d pending notices or alerts, %d emails, err=%v", pending, app.TestMailer.TotalSend(), err)
	}
	// A delivery outage for an existing payer must remain retryable.
	now := time.Now().UTC()
	insertContract(t, app, "account:"+testUserID, billing.Terms{Plan: "pro", Interval: "monthly", Seats: 1}, now, now.AddDate(0, 1, 0), now.AddDate(0, 1, 0))
	for _, q := range []string{
		"INSERT INTO billing_notices(subject,kind,source,created) SELECT subject,'paid','retry',3 FROM billing_contracts WHERE mode='mock'",
		"UPDATE billing_contracts SET mode='test'",
	} {
		if _, err := app.DB().NewQuery(q).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	app.Settings().SMTP.Enabled = false
	if err := p.Notify(""); err == nil {
		t.Fatal("delivery outage was silently discarded")
	}
	if _, err := app.DB().NewQuery("UPDATE billing_notices SET next=0 WHERE sent=0").Execute(); err != nil {
		t.Fatal(err)
	}
	app.Settings().SMTP.Enabled = true
	if err := p.Notify(""); err != nil || app.TestMailer.TotalSend() != 1 {
		t.Fatalf("failed to retry after SMTP recovered: %v", err)
	}
}

func TestPaymentMismatchAlert(t *testing.T) {
	app := setupTestApp(t)
	defer app.Cleanup()
	for _, q := range []string{
		"INSERT INTO billing_monitor(mode,completed) VALUES('mock',unixepoch())",
		"INSERT INTO billing_contracts(subject,mode,customer) VALUES('account:a','mock','cst_fixture')",
		`INSERT INTO billing_orders(id,subject,kind,state,created,started,revision,quote,payment) VALUES('order','account:a','first','open',unixepoch(),unixepoch(),1,'{"Gross":2900}','tr_known')`,
	} {
		if _, err := app.DB().NewQuery(q).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	p := reviewPayments(t, app, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/mollie/payments/tr_known" {
			t.Error("unexpected provider lookup")
			w.WriteHeader(404)
			return
		}
		_, _ = w.Write([]byte(`{"id":"tr_known","customerId":"cst_fixture","mode":"test","sequenceType":"first","status":"paid","method":"creditcard","metadata":{"reference":"order"},"amount":{"currency":"EUR","value":"28.99"}}`))
	})
	count := func(want int) {
		t.Helper()
		if err := p.Notify("ops@example.org"); err != nil {
			t.Fatal(err)
		}
		var n int
		if err := app.DB().NewQuery("SELECT count(*) FROM billing_notices WHERE kind='attention'").Row(&n); err != nil || n != want {
			t.Fatalf("alerts=%d want=%d err=%v", n, want, err)
		}
	}
	if err := p.Reconcile(t.Context(), "tr_unknown"); err != nil {
		t.Fatal(err)
	}
	count(0)
	for range 2 {
		if err := p.Reconcile(t.Context(), "tr_known"); err != billing.ErrReview {
			t.Fatalf("mismatch accepted: %v", err)
		}
		count(1)
	}
	if _, err := app.DB().NewQuery("DELETE FROM billing_notices").Execute(); err != nil {
		t.Fatal(err)
	}
	if _, err := app.DB().NewQuery("UPDATE billing_monitor SET unmatched=unixepoch()-86401").Execute(); err != nil {
		t.Fatal(err)
	}
	count(0)
}
