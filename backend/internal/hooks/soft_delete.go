package hooks

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/forms"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/types"
)

func SoftDelete(app core.App) {
	// Helper hook that keeps a record of the deleted data as an alternative to soft deletes
	// Inspiration: https://brandur.org/fragments/deleted-record-insert
	app.OnRecordDeleteRequest().BindFunc(func(e *core.RecordRequestEvent) error {
		if !ShouldCopyDeletedRecord(e.Record.Collection().Name) {
			return e.Next()
		}

		collection, err := app.FindCollectionByNameOrId(deletedCollectionName)
		if err != nil {
			return err
		}

		record := core.NewRecord(collection)

		form := forms.NewRecordUpsert(app, record)
		form.Load(map[string]any{
			"collection": e.Record.Collection().Name,
			"deleted_at": types.NowDateTime(),
			"record":     e.Record,
		})

		if err := form.Submit(); err != nil {
			return err
		}

		return e.Next()
	})
}
