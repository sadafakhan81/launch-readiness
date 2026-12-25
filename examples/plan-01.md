# Risk brief: Remove a retired add-on app

> We've replaced an old add-on app and want to remove it from customer accounts. One team will send a list of IDs to another team, which will run our existing deletion script on all of them in production.

## 1. A large-scale automated deletion could inadvertently remove too many resources if the input list or the script logic is flawed.

- **The plan says:** "run our existing deletion script on all of them in production."
- **It happened before:** Amazon, 2017-02-28. An authorized S3 team member executed a command to remove servers, which was intended to be a small-scale operation.
- **Why it failed:** The tool let one command remove too many servers too quickly, with nothing to stop it. Key parts of S3 had not been fully restarted in years, so recovery took longer than expected.
- **What was missing:** A limit in the tool that refuses to remove servers when it would leave a system below the minimum it needs, and that removes them slowly.
- **Ask the team:** Does the deletion script enforce a strict rate limit and maximum batch size to prevent removing more resources than intended in a single run, and can you provide proof of this throttling mechanism?
- **Source:** https://aws.amazon.com/message/41926/ (record checked by a person)

## Decision

- [ ] Go
- [ ] No go

Decided by: ____________  Date: ____________

Searched 15 past incidents from before 2022-04-05. This brief was drafted by AI to help a person decide. It can miss risks, so read the sources before relying on it.
