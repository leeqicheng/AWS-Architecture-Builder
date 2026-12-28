# AWS Architecture Builder

**Draw AWS architecture diagrams with the complete, official AWS Architecture Icons — in one HTML file that
runs offline in your browser.** Bring your existing draw.io diagrams along: they import as editable diagrams.

![The editor showing a three-tier web application imported from draw.io](docs/images/editor.png)

- **Every official AWS icon:** 809 of 809 icons from AWS's own icon package (`Icon-package_07312026`),
  generated from the package and proven complete by an [automated audit](AWS-ICON-AUDIT.md).
- **Import from draw.io:** open `.drawio` files and draw.io PNG/SVG exports, and get the official icons,
  proper boundaries and your connections back.
- **Nothing to install, nothing sent anywhere:** a single HTML file with no server, no sign-in and no
  network access. It works on a plane.

## Get started in 30 seconds

1. Get the app. Either:
   - open [`app/AWS Architecture Builder.html`](app/AWS%20Architecture%20Builder.html) on GitHub and
     click **Download raw file** (about 3.5 MB), or
   - choose **Code → Download ZIP** and use the `app/` folder inside it.
2. Double-click the file. It opens in your browser. It is tested in Chrome and Edge; current Firefox
   and Safari should also work.
3. Drag icons from the library onto the canvas, or click **Open / Import** and choose a draw.io file.

To try an example, open [`examples/three-tier-web-app.drawio`](examples/three-tier-web-app.drawio).

## Examples

| File | What it is |
|---|---|
| [`three-tier-web-app.drawio`](examples/three-tier-web-app.drawio) | A draw.io diagram drawn with draw.io's AWS shapes: CloudFront, WAF, Route 53, S3, an ALB, and EC2 and RDS in two Availability Zones |
| [`three-tier-web-app.awsarch.json`](examples/three-tier-web-app.awsarch.json) | The same diagram after import, saved by this app. It embeds every icon it uses. |
| [`three-tier-web-app.svg`](examples/three-tier-web-app.svg) | The SVG export, which is self-contained and ready for documents and wikis |

## Import your draw.io diagrams

Click **Open / Import**, or drop a file onto the canvas.

| You have | What you get |
|---|---|
| A `.drawio` or `.xml` file (compressed or not, one or many pages) | An editable diagram. For files with several pages, you choose which page. |
| A PNG or SVG exported from draw.io (with draw.io's default *Include a copy of my diagram*) | An editable diagram, read from the copy hidden inside the image |
| A PNG or JPG without embedded diagram data (for example exported from Visio) | **Try converting image** finds AWS icons, rectangles, ellipses, diamonds, boundaries and the lines between them, and reads the words when the add-on folder is available. The picture stays underneath, faded, until you remove it. **Use as background** keeps only the picture for tracing. |
| Another supported picture (such as a plain SVG) | A locked background picture to trace over with real icons. |

Image conversion runs offline and works best on sharp diagrams with coloured AWS icons. Review the proposed matches before replacing the current canvas. Add original labels, boundaries, and missed connections in the editor.

![The import summary after opening a draw.io file](docs/images/drawio-import-report.png)

What the import does:

- **AWS shapes become official icons.** 873 of draw.io's 902 AWS shapes map onto the official package
  (97%). Where the match isn't exact, for example draw.io's per-type EC2 icons, the summary lists the
  closest official icon it used.
- **Shapes that can't be matched aren't guessed.** They become clearly labelled grey boxes, and the
  summary lists them.
- **AWS groups become boundaries.** These include AWS Cloud, Region, VPC, public and private subnets,
  Auto Scaling group and account. Rectangles you drew around other shapes become boundaries too, so
  nesting works: move a VPC and everything inside moves with it.
- **Text, boxes, pictures and connections stay editable.** Connection labels, dashed lines and draw.io
  bend points are kept. Other lines are drawn with right angles, and can be bent or routed around shapes.

## Features

<table>
<tr>
<td width="50%" valign="top">

**Search that understands AWS shorthand.** `TGW`, `VPCE`, `NLB`, `R53`, `SG`, `NACL` and `IPAM` find
the right icon, as do partial and alternative names such as `Lattice` or `PrivateLink`.

<img src="docs/images/search.png" alt="Searching for TGW" width="300">

</td>
<td width="50%" valign="top">

**Boundaries for every architecture zone.** All official AWS group styles, plus Organization, OU, AZ,
security group, EKS and ECS clusters, DMZ and more. They nest, resize, lock and restyle.

<img src="docs/images/boundaries.png" alt="Architecture group boundaries" width="300">

</td>
</tr>
</table>

**Numbered steps for walkthroughs**, such as a Technology Risk Assessment (TRA):
- Select a component and click **+ Step**. A numbered badge appears next to it, with an arrow pointing at
  it, in the spot that covers the least of your drawing.
- Type the words for the step in the properties panel.
- Steps move with their component. To point a step somewhere else, drag the red dot under its badge onto
  another component.
- **Steps legend** adds a box that lists every step in order and keeps itself up to date.
- **Renumber** closes gaps after you delete a step. Each step's colour can be changed, and its words can
  be shown only in the legend.

![Numbered steps pointing at components, with the steps legend](docs/images/steps.png)

- **Library tabs:** All AWS Icons, Services, Resources, Architecture Groups, Networking, Security,
  Servers & Clients, VPC Lattice, Enterprise Infrastructure, Custom Icons, Favourites and Recently Used, plus a filter for every category.
  Use **Servers & Clients** to draw paths such as **Browser Client → Internet → Edge Gateway → Web Server**.
  The tab includes generic servers, laptops, workstations, phones, public clients and network interfaces.
  They are available offline, and diagrams embed the SVGs they use.
- **Canvas:**
  - Drag and drop, move, resize, lock, relabel, duplicate and delete.
  - Connect items by dragging a blue dot from any side. Drop near a side of the target to pin it there.
     Select the connection and choose **Arrowheads → Both ends** for a two-way arrow. Connections can also have labels and dashed lines.
  - **Lines are drawn with right angles straight to their target**, through other shapes if they are in
    the way, so you decide where each one goes: bend it by hand, or tick **Route lines around shapes**
    (diagram panel, with nothing selected) to have every line find its own way around icons, labels and
    boundary titles. A single line can also be set to go around or through shapes in its own panel.
    Lines re-route live as you move things; on big diagrams only the lines near what you drag move until
    you let go.
  - To bend a line by hand, select it and drag a blue square; drag a white dot to move a bend, and
    double-click it to remove it. Any line can also be switched to *Straight*, or all at once.
  - To choose where a line attaches, drag the diamond at its end to another side of the shape. Drop it
    on another shape to reconnect, or on empty canvas to leave the end free. Double-click it to unpin.
  - Select several items by Shift-dragging a rectangle on empty canvas, or Shift-click them one by one;
    then move, duplicate or delete them together.
  - Copy and paste selected canvas items with **Ctrl+C / Ctrl+V** (or **⌘C / ⌘V** on Mac).
    Boundaries include their contents, and connections between copied items travel with them.
    You can paste into another builder tab. Use **Ctrl+D / ⌘D** for a quick duplicate.
  - Undo and redo, and pan and zoom.
  - **Your work is guarded:** Ctrl+S saves, the browser asks before you leave with unsaved changes, and if
    the app is open in two windows only the first autosaves (the second tells you) so they can't overwrite
    each other.
  - **Arrange:** align and evenly space selected shapes, bring to front or send to back, and press **?** for
    the list of shortcuts.
  - **Rename in place:** double-click a shape, a line or a tab to type its name there.
  - **Drawing shapes:** a *Shapes* tab with 55 basic, arrow and flowchart shapes, drawn by this project and
    named as Visio users know them.
  - **Visio:** open `.vsdx` drawings and `.vssx` stencils (shapes are drawn from your own file), and export a
    diagram as `.vsdx`. Themes, gradients and shadows are not reproduced; not yet tried in Visio itself.
  - **Line styles:** colour, thickness and solid, dashed or dotted lines, as in PowerPoint.
  - **Tabs:** open several diagrams in one window. *New* or **+** starts a new diagram in its own tab, and
    *Open / Import* opens files in new tabs. Each tab keeps its own undo history; all tabs come back next time.
  - Autosaves in the browser.
- **Honest artwork:** official icons are used exactly as AWS ships them. 31 components with no official
  icon, such as Lattice listeners and TGW route tables, get separate SVG symbols tagged `SHAPE`.
  The **VPC Lattice** tab brings together the official service icon, a resizable Service Network
  boundary, and the standalone Service Network, service, listener, target group, endpoint,
  resource gateway and other resource symbols. See AWS's [Service Network diagram](https://docs.aws.amazon.com/vpc-lattice/latest/ug/service-networks.html) and [Resource Gateway diagram](https://docs.aws.amazon.com/vpc-lattice/latest/ug/resource-gateway.html) for examples.
- **Your own icons:** upload SVG or PNG icons into the *Custom Icons* tab. SVGs are sanitised first.
- **Exports:** self-contained SVG, PNG, HTML page, and a diagram file (`.awsarch.json`) that embeds every
  icon it uses, so it opens anywhere.
- **Offline icon updates:** when AWS publishes a new icon package, download the ZIP on any connected
  machine and import it under **Icon Library**.
  - You review what was added, updated, renamed and removed before installing.
  - Existing diagrams keep working: removed icons are kept as legacy icons, and renamed icons are
    redirected.

![Offline icon library management](docs/images/icon-library.png)

### What's new

The **What's new** button at the bottom right lists every version of the app with its new features,
improvements and bug fixes. A red dot shows when there is a version you haven't looked at yet.

### Edit password

Use **Password…** in the toolbar to give a diagram an edit password before you save it. Anyone can open
the saved file and view, zoom, copy and export the diagram. Editing it needs **Unlock to edit** and the
password.

- The file holds a salted check of the password (PBKDF2-SHA256), never the password itself.
- If the file is changed in a text editor without the password, the app warns you when you next unlock it.
- The diagram is not encrypted, because it has to stay viewable. The password stops edits in the app and
  shows outside edits. It does not stop someone who rewrites the file by hand from removing it.
- If you forget the password, you can still view and export the diagram, but not edit it.

## Putting it on SharePoint

`app/SharePoint/TAD.aspx` is the same single-file app, named `.aspx`. SharePoint (2010 and later) shows
`.aspx` pages in the browser, but downloads `.html` files instead of showing them. Upload it to a document
library or *Site Assets* and click it.

**Add-on folder.** Upload the `app/SharePoint/assets` folder to the same place, so that `assets/TAD/` sits
beside `TAD.aspx`. It holds libraries that are too big for the single file; today that is text
recognition (Tesseract, see `THIRD-PARTY-NOTICES.md`), about 9 MB. The page reads the folder only when a
feature needs it, checks every file against a fingerprint built into the page, and works without the
folder. A page opened from disk cannot read the folder (browsers forbid it), so the add-ons work only
when the page is served from a site. The files are named `.bin` so SharePoint treats them as plain data.

- It contains no server code. The build checks that nothing in it looks like ASP.NET code (`<%`,
  `#include`, `runat=`), so SharePoint's page parser passes it through unchanged.
- The file is pure ASCII, so it works whatever character encoding the server assumes. An end-to-end check
  serves it over plain http with a Windows-1252 header, as SharePoint can.
- Over plain http the browser offers no Web Crypto; the edit password uses its built-in fallback.
- Diagrams are kept in each person's browser for that site, and in the files they save. Nothing is
  stored on SharePoint unless you upload a saved diagram file.
- Use Microsoft Edge or Google Chrome. Internet Explorer, and Edge in Internet Explorer mode, can't run
  the app: the page then says so instead of staying blank.

## Privacy and security

- **Nothing leaves your site.** The page's Content-Security-Policy allows requests only to the site the
  page itself is on (`connect-src 'self'`), and the app uses that only to read its add-on folder
  `assets/TAD/` when a feature needs it. There are no update checks, analytics or fonts from the web.
  Opened from disk, it makes no requests at all.
- **Your diagrams stay on your computer:** in your browser's storage and in files you save.
- **Imported files are treated as untrusted.** SVGs are sanitised; icons are shown only as images, where
  scripts can't run; and every label is escaped. More detail is in [Security](#security) below.

## Build from source

```bash
npm install
npm run build             # -> dist/AWS-Architecture-Builder.html (single file, works from file://)
npm run dev               # development server
npm run release           # rebuild the portable app/ folder
npm run docs:screenshots  # regenerate README screenshots and examples/ exports (after a build)
```

Requirements: Node.js 22 or newer. The app itself has no runtime dependencies.
Contributors and AI agents continuing the work should read [REVISION.md](REVISION.md) first.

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
  - `connect-src 'self'`: the only requests are for the add-on folder beside the page, and each file is
    checked against a SHA-256 fingerprint built into the page before it is used.
  - `worker-src blob:` and `'wasm-unsafe-eval'`: verified add-on code runs in a worker made from those bytes.
  - The standalone file allows its inline scripts only by SHA-256 hash.
- Icons are displayed only through `<img>` and SVG `<image>` elements, where SVG cannot run scripts.
- Imported packages and custom icons are inspected and sanitised as well. Scripts, event handlers,
  `foreignObject` and external references are removed.
- Diagram files are validated on load, and every label is escaped.

## AWS icons

The AWS Architecture Icons are provided by Amazon Web Services for creating architecture diagrams. Their use
is subject to AWS's terms, which are on the official icons page. Resource shapes and generic symbols in this
project are original artwork and are not AWS icons.

## License

The code is under the [MIT License](LICENSE). The AWS Architecture Icons belong to Amazon Web Services and
are not covered by the MIT License (see above). The draw.io shape vocabulary in `src/app/drawio-aws-titles.ts`
is under the Apache License 2.0.
