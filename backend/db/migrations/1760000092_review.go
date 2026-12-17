package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(func(app core.App) error {
		prefs, err := app.FindCollectionByNameOrId("user_preferences")
		if err != nil {
			return err
		}
		prefs.Fields.Add(&core.BoolField{Name: "require_review"})
		if err := app.Save(prefs); err != nil {
			return err
		}
		_, err = app.DB().NewQuery("CREATE TABLE request_reviews (binding TEXT PRIMARY KEY, expires INTEGER NOT NULL)").Execute()
		return err
	}, nil)
}
