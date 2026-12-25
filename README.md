# Sanctions Search: data branch

This orphan branch holds the normalized sanctions-list snapshots that the site
is built from. It shares no history with the code on `master`, and it has no
workflows. The daily refresh job (`.github/workflows/refresh.yml` on `master`)
commits here as `github-actions[bot]` after every successful check.

```
datasets/<dataset>/
  meta.json          dataAsOf, source URL, Last-Modified, sha256, counts, lastChecked
  entities.ndjson    one entity per line, sorted by id, stable key order
  tombstones.json    entries removed from the list: id, name, removedOn
changes/
  <date>.json        per refresh: per dataset, entries added, removed and modified
```

- The raw source files (OFAC's 111 MB XML) are not committed. `meta.json`
  records their sha256 and `Last-Modified`, so each snapshot can be traced to
  its source.
- The first snapshot of a dataset is a baseline and has no change log.
- When a publisher has released nothing new, the commit changes only
  `lastChecked` in `meta.json`. The site shows that date.
- The entity schema is `src/lib/schema.ts` on `master`; the layout is
  described in `pipeline/snapshot.ts`.

This is an independent copy of public data, not an official source. Always
verify a possible match on the publisher's own record.
