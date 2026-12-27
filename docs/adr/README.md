# Architecture decision records

The significant decisions behind RequestBin, newest last. Each record is short on purpose:
context, decision, consequences. Read them before proposing a change that cuts across one.

| #                                             | Decision                                                                       |
| --------------------------------------------- | ------------------------------------------------------------------------------ |
| [0001](0001-storage-behind-an-interface.md)   | Storage sits behind a small synchronous interface                              |
| [0002](0002-realtime-via-sse.md)              | Realtime updates use SSE with in-process fan-out                               |
| [0003](0003-two-independent-credentials.md)   | Capture and management use two independent credentials                         |
| [0004](0004-per-bin-advisory-lock.md)         | Bin caps stay exact with a per-bin advisory lock                               |
| [0005](0005-no-server-side-networking.md)     | The server never fetches arbitrary URLs; replay and forwarding live in the CLI |
| [0006](0006-sortable-request-ids.md)          | Request ids are sortable and double as the pagination cursor                   |
| [0007](0007-accounts-workspaces-and-roles.md) | Accounts, workspaces and roles are optional, and the anonymous bin stays       |
