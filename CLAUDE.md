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
- Add an entry at the top of `src/app/changelog.ts` (shown under *What's new* in the app) for any change users can notice, and set the same version in `package.json`.
- Revert `AWS-ICON-AUDIT.md` and `aws-icon-audit.json` if only their timestamp changed.

See `REVISION.md` for the project state and history.
