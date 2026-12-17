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

## Rule key lifecycle and threat model before storage

Each publication uses a fresh CGH1 hybrid HPKE envelope for each active Membership.
Use the existing Account public key directory and sealed-box implementation.
Bind the Organisation, revision and recipient Account in the authenticated purpose.
No shared long-lived rule key exists. No Project or Message key changes hands.
The authenticated publication API establishes the publisher's role. Base-mode
HPKE alone does not authenticate a publisher against a malicious server.
As for Project sharing, trust the delivered app, server authorisation and public key directory.

A newly unlocked device uses the same Account key pair. A missing envelope,
a locked vault or a failed open blocks sending. Adding a Member or replacing
an Account key needs republication by an authorised editor. Block that Account
until provisioned. Check current Membership on each fetch. Never include a
revoked Account in future publications. Revocation cannot erase prior knowledge.

Members can inspect everything the matcher can use. Never put passwords in
these rules. A modified client can omit detection or copy work outside Cognos.
The server checks revision and permitted operations. It cannot attest to matching
or human attention. Exports, public links and earlier Messages remain unchanged.
