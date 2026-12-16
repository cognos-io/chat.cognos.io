// Package mollie implements on-demand card payments. Only Cognos schedules renewals.
package mollie

import (
	"context"
	"net/url"
	"regexp"
	"strings"

	w "github.com/cognos-io/chat.cognos.io/backend/internal/billingwire"
)

const Base = "https://api.mollie.com/v2"

type Client struct {
	w.Client
	Mode, PublicURL, MockURL string
}

type Amount struct {
	Currency string `json:"currency"`
	Value    string `json:"value"`
}

func EUR(n int64) Amount { return Amount{"EUR", w.Decimal(n)} }

type Payment struct {
	ID, Mode, CustomerID, MandateID, Status, SequenceType, Method, PaidAt string
	Amount, AmountRefunded, AmountChargedBack                             Amount
	Metadata                                                              struct{ Reference string }
	Links                                                                 struct{ Checkout struct{ Href string } } `json:"_links"`
}

var identifier = regexp.MustCompile("^[a-zA-Z0-9_-]{1,96}$")

func (c Client) Customer(ctx context.Context, ref string) (string, error) {
	var v struct{ ID, Mode string }
	err := c.Call(ctx, "/customers", "customer-"+ref, map[string]any{"name": "Cognos " + ref}, &v)
	if err != nil || !strings.HasPrefix(v.ID, "cst_") || !identifier.MatchString(v.ID) || v.Mode != c.Mode {
		return "", w.ErrProvider
	}
	return v.ID, nil
}

func (c Client) Create(ctx context.Context, customer, mandate, ref string, cents int64, org bool) (Payment, error) {
	var p Payment
	body := map[string]any{"amount": EUR(cents), "description": "Cognos " + ref, "customerId": customer, "metadata": map[string]string{"reference": ref}, "webhookUrl": c.PublicURL + "/webhooks/mollie"}
	if mandate == "" {
		path := "/account/billing"
		if org {
			path = "/account/team"
		}
		body["sequenceType"] = "first"
		body["method"] = "creditcard"
		body["redirectUrl"] = c.PublicURL + path + "?payment=pending"
		if org {
			body["redirectUrl"] = c.PublicURL + path + "?tab=billing&payment=pending"
		}
	} else {
		body["sequenceType"] = "recurring"
		body["mandateId"] = mandate
	}
	if err := c.Call(ctx, "/payments", ref, body, &p); err != nil || !p.Matches(c.Mode, customer, ref, mandate, cents) {
		return Payment{}, w.ErrProvider
	}
	if mandate == "" && p.Status != "paid" && !c.checkoutURL(p.Links.Checkout.Href) {
		return Payment{}, w.ErrProvider
	}
	return p, nil
}

func (c Client) checkoutURL(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.User != nil {
		return false
	}
	if c.MockURL != "" {
		return u.Scheme+"://"+u.Host == c.MockURL
	}
	return u.Scheme == "https" && (u.Host == "www.mollie.com" || u.Host == "checkout.mollie.com" || u.Host == "mollie.com")
}

func (p Payment) Matches(mode, customer, ref, mandate string, cents int64) bool {
	if !identifier.MatchString(p.ID) || !strings.HasPrefix(p.ID, "tr_") || p.Mode != mode || p.CustomerID != customer || p.Amount != EUR(cents) || p.Metadata.Reference != ref {
		return false
	}
	if mandate != "" {
		return p.SequenceType == "recurring" && (p.Method == "creditcard" || p.Status != "paid") && p.MandateID == mandate
	}
	return p.SequenceType == "first" && (p.Method == "creditcard" || p.Status != "paid")
}

func (c Client) Get(ctx context.Context, id string) (Payment, error) {
	var p Payment
	if !identifier.MatchString(id) {
		return p, w.ErrProvider
	}
	err := c.Call(ctx, "/payments/"+id, "", nil, &p)
	if err != nil || p.ID != id {
		return Payment{}, w.ErrProvider
	}
	return p, nil
}

// MandateValid returns false without error only for a missing local mandate
// or a verified invalid one. A failed lookup is not a customer decline.
func (c Client) MandateValid(ctx context.Context, customer, mandate string) (bool, error) {
	if mandate == "" {
		return false, nil
	}
	var v struct{ ID, Status, Method, Mode string }
	if !identifier.MatchString(customer) || !identifier.MatchString(mandate) ||
		c.Call(ctx, "/customers/"+customer+"/mandates/"+mandate, "", nil, &v) != nil ||
		v.ID != mandate || v.Method != "creditcard" || v.Mode != "" && v.Mode != c.Mode {
		return false, w.ErrProvider
	}
	switch v.Status {
	case "valid":
		return true, nil
	case "invalid":
		return false, nil
	default:
		return false, w.ErrProvider
	}
}

type Refund struct {
	ID, PaymentID, Status string
	Amount                Amount
}

func (c Client) Refunds(ctx context.Context, id string) ([]Refund, error) {
	var r struct {
		Embedded struct{ Refunds []Refund } `json:"_embedded"`
	}
	if !identifier.MatchString(id) || c.Call(ctx, "/payments/"+id+"/refunds", "", nil, &r) != nil {
		return nil, w.ErrProvider
	}
	return r.Embedded.Refunds, nil
}
