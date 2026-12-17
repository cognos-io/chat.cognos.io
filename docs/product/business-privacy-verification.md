# Business privacy verification

## Dispatch inventory at 36e8ac7e

| Operation                                        | Authority and payer before changes                                                    | Required gate                                                                             |
| ------------------------------------------------ | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Stream, follow-up, edit, fork, retry, regenerate | Conversation access and writable Project, stored billing subject only when persisting | Resolve even with persist false. Check before saving and at handoff.                      |
| Temporary completion, title                      | Verified Account, personal                                                            | Keep temporary work personal. Bind Project titles to their Conversation or suppress them. |
| Search and inline file or image input            | Part of the text gateway request                                                      | Check scope before attaching context.                                                     |
| Generated image and text fallback                | Conversation access, writable Project and resolved hold, or personal temporary        | Gate before hold and gateway.                                                             |
| Automatic compaction and parsing retry           | Participant, writable Project and resolved double bound                               | Recheck each attempt. Manual encrypted summaries make no upstream call.                   |

Bifrost config sets MaxRetries to zero. No scheduled Model worker was found.
Catalogue refresh carries no Message. A client can always copy text to a new personal request.
