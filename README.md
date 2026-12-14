# AWS Architecture Builder

> Continuing this work? Read [REVISION.md](REVISION.md) first.

An offline, standalone AWS architecture diagram editor that bundles the **complete official AWS Architecture
Icons library**. The catalogue isn't a hand-maintained list. A build-time generator produces it from the
official package, and an automated audit proves that every icon is included.

- **Icon package:** `Icon-package_07312026` from <https://aws.amazon.com/architecture/icons/>
  (SHA-256 `d2d166c453526471749d520e0db022c459abef759d2946cf2dd1d1c992dc6526`).
- **Coverage:** 809 of 809 unique icons (100%). See [AWS-ICON-AUDIT.md](AWS-ICON-AUDIT.md) and
  [aws-icon-audit.json](aws-icon-audit.json).
- **No runtime dependencies, no backend, no network access.** `dist/AWS-Architecture-Builder.html` is a single
  file that runs from disk.

## Just want to use it?

Copy the [`app/`](app/) folder anywhere and double-click **`AWS Architecture Builder.html`**. It opens
in your browser and works offline, with no installation. Refresh the folder after code changes with
`npm run release`.

## Quick start

```bash
npm install
npm run build            # -> dist/AWS-Architecture-Builder.html (single file, works from file://)
                         #    dist/index.html + assets (for static hosting)
npm run dev              # development server
```

Open `dist/AWS-Architecture-Builder.html` in a browser. Nothing else is needed.

## Features

- **Library tabs:** All AWS Icons, AWS Services, AWS Resources, AWS Architecture Groups, AWS Networking,
  AWS Security, Enterprise Infrastructure, Custom Icons, Favourites and Recently Used. A category filter
  lists every category found in the package.
- **Search:** case-insensitive, with partial matches, abbreviations and alternative names. For example
  `Lattice`, `VPCE`, `PrivateLink`, `TGW`, `NLB`, `ALB`, `GWLB`, `ENI`, `R53`, `SG`, `NACL`, `IPAM` and
  `Cloud WAN` all work.
- **Canvas:**
  - Drag any catalogue entry onto the canvas, or click or press Enter on it to add it at the centre.
  - Move, resize (corner handles), lock, relabel, duplicate and delete items. Change their z-order.
  - Connect items by dragging the blue dot. Connections can have labels and dashed lines.
  - Undo and redo, pan and zoom, and keyboard shortcuts.
  - The diagram is saved automatically in the browser.
- **Boundaries (architecture groups):**
  - Every official AWS group icon becomes a boundary preset automatically.
  - 21 more configurable boundaries cover the remaining zones: Organization, OU, AZ, isolated subnet,
    security group, Lattice service network, TGW network, Cloud WAN segment, Outposts, EKS, ECS and
    OpenShift clusters, Kubernetes namespace, corporate network, security zone, DMZ, shared services,
    management, application and database zones, and a custom boundary.
  - Boundaries nest by geometry. Moving a boundary moves its contents. Boundaries can be resized and
    locked, and have custom labels and styles.
- **Resource shapes:** 26 components have no official icon, for example Lattice listeners, Transit Gateway
  route tables and security groups. Each one is a neutral, dashed tile with a visible `SHAPE` tag, so it is
  never mistaken for AWS artwork. Generic enterprise symbols are tagged `GENERIC`, and official icons use
  their original artwork unchanged.
- **Import from draw.io / diagrams.net** (*Open / Import*, or drop the file on the canvas):
  - Reads `.drawio` / `.xml` files, compressed or not, and PNG and SVG images exported from draw.io with
    the diagram embedded (draw.io's default *Include a copy of my diagram*). Multi-page files ask which page to import.
  - AWS shapes (`mxgraph.aws4`, older `aws3` and draw.io's AWS image library) become icons of the
    installed official package. They are matched by name against the generated catalogue, with no
    hand-kept mapping list: 883 of draw.io's 902 AWS 2025 shapes map (98%). EC2 instance-type shapes use
    the EC2 Instance icon.
  - AWS groups become the matching boundaries (AWS Cloud, Region, VPC, public and private subnet,
    Auto Scaling group, account, data centre and so on). Containers and plain rectangles drawn around
    other shapes become boundaries with their draw.io colours, and nesting is rebuilt.
  - Text, rectangles, rounded boxes, ellipses and embedded pictures stay editable. Connections keep
    their labels and dashed style, and are drawn as straight arrows.
  - After the import, a report lists closest-match icons, AWS shapes with no official icon (kept as
    labelled grey boxes, never guessed) and anything simplified or skipped, such as lines that are not
    connected at both ends.
  - Any other picture (PNG, JPG, SVG) is placed as a locked background to trace over.
    Unlock it to move or delete it.
- **Exports:** a self-contained SVG and an HTML page (all icons embedded as `data:` URIs), PNG, and diagram
  JSON with a snapshot of every icon it uses. A saved diagram therefore opens correctly even in an
  installation whose library no longer contains those icons.
- **Offline icon library management** (*Icon Library* button):
  - View the installed package's version, source, download date and SHA-256.
  - Import a newer official ZIP from disk and review the changes: new icons are previewed, and updated,
    renamed and removed icons are listed.
  - On install, removed icons are kept as *legacy* icons and renamed icons get redirects, so existing
    diagrams keep working.
  - Rebuild the search index, export the catalogue (manifest JSON) or the library bundle, or revert to the
    bundled package.
  - The application never checks for updates online.

## How the icon catalogue is built

| Step | Command | Output |
|---|---|---|
| Download the official package (developers only; the current ZIP is already committed) | `npm run icons:fetch` (or `-- --file Icon-package.zip` offline) | `vendor/aws-icon-package/*.zip`, `package-info.json` |
| Generate the catalogue | `npm run icons:build` | `icon-library/aws-icons-manifest.json`, `icon-library/source-inventory.json`, `icon-library/assets/**` |
| Bundle for offline use | runs as part of `npm run build` | `public/aws-icon-library.js` |
| Completeness audit | `npm run audit:icons` | `aws-icon-audit.json`, `AWS-ICON-AUDIT.md` |

The generator in `src/icon-library/core/` is shared by the Node build and the in-app importer:

1. Walks every entry of the ZIP recursively. It needs no knowledge of particular services.
2. Classifies each file by its package section and filename prefix. The kinds are service, resource,
   category, group and general. It also reads the category folder, size, theme (Light or Dark, in either
   position) and `@5x` scale.
3. Groups all sizes, formats, resolutions and themes of the same icon into one catalogue entry.
   - It bundles the largest SVG plus the dark variant where one exists, copied byte for byte.
   - When the same name appears with different artwork in two categories, it keeps both icons, for
     example AWS Compute Optimizer in Compute and in Management.
4. Generates display names, service and resource names, categories and aliases (acronyms plus
   well-known abbreviations). Folders that are spelled differently but mean the same category are merged,
   for example `Management-Tools` and `Management-Governance`.
5. Records a disposition for every file in the package: primary, theme, size, format or resolution
   variant, cross-category duplicate, or excluded with a reason.

New services and categories in a future package appear without any code changes, and the importer's unit
tests cover this. `src/icon-library/core/taxonomy.ts` holds two optional enrichment tables: official
display names for known category folders, and search abbreviations. Neither table controls which icons
exist.

## Verification

```bash
npm test                 # unit tests: generator, update/merge, search, mandatory components, model
npm run build
npm run audit:icons      # 5-stage completeness audit (incl. headless-browser render of every icon)
npm run test:e2e         # real mouse drag & drop, nesting, lock/resize, exports, offline update
npm run verify           # all of the above
```

The audit and the end-to-end tests run the built single-file app in headless Chromium with networking
disabled. They need Playwright, which they find either in the project or in the global npm installation.

## Security

- A strict Content-Security-Policy:
  - `connect-src 'none'`: the app makes no network requests.
  - The standalone file allows its inline scripts only by SHA-256 hash.
- Icons are displayed only through `<img>` and SVG `<image>` elements, where SVG cannot run scripts.
- Imported packages and custom icons are inspected and sanitised as well. Scripts, event handlers,
  `foreignObject` and external references are removed.
- Diagram files are validated on load, and every label is escaped.

## AWS icons

The AWS Architecture Icons are provided by Amazon Web Services for creating architecture diagrams. Their use
is subject to AWS's terms, which are on the official icons page. Resource shapes and generic symbols in this
project are original artwork and are not AWS icons.
