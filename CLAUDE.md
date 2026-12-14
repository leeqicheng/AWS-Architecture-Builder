# Working on this repository

## Workflow (owner's standing instruction)

When a change is finished, do all of this without asking:

1. Commit the change.
2. Push it.
3. Open a pull request to `main`.
4. Merge the pull request.

Before committing:

- Run `npm run verify`.
- Run `npm run release`, so the portable `app/` folder is rebuilt.
- Revert `AWS-ICON-AUDIT.md` and `aws-icon-audit.json` if only their timestamp changed.

See `REVISION.md` for the project state and history.
