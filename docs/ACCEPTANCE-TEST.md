# Acceptance test with real samples

Date: 2026-12-28. Package 9 of the improvement plan.

## In short

| What a colleague sends | What to expect |
|---|---|
| A Visio drawing (`.vsdx`) | **Good.** Shapes, text, colours, pictures, pages and lines come across and are editable. Check captions and line paths. |
| A Visio stencil (`.vssx`) | **Usable.** The shapes are listed and can be added, as outlines without the stencil's colours. |
| A PNG saved by draw.io with the drawing inside | **Very good.** Opened as a draw.io drawing, with official AWS icons. |
| Any other picture, including a picture exported from Visio | **Poor to usable with touch-up.** A starting point to redraw over, not a conversion. |

Ask for the `.vsdx` whenever it exists.

## What was tested and how

The built single-file app (`dist/AWS-Architecture-Builder.html`) was driven in Chromium with Playwright.

- **Visio drawings:** 19 files. Each was opened, every page was compared by eye with a LibreOffice render
  of the same file, then exported with *Export › Visio*, opened again (the number of shapes and lines had
  to match) and the export rendered with LibreOffice.
- **Stencils:** 4 files. Each was opened into an empty drawing, the *From this file* list was checked and
  three shapes were added.
- **Pictures:** converted with the text-reading add-on (`assets/TAD/`) served over local http, and compared
  by eye with the background picture shown and removed. One picture was also converted without the add-on.

The samples were downloaded for testing only. None of them, and nothing taken from them, is in the
repository. "No licence stated" means none was found beside the file; it does not mean the file is free to
reuse. Desktop Visio was not available, so the Visio export was checked with this app and LibreOffice only.

## Visio drawings

No file caused an error or took more than one second to open, and all 19 kept the same number of shapes
and lines through export and re-opening.

Sources: `raw.githubusercontent.com/<path>` unless a full address is given.

| Sample | Source | Origin and licence | What came across | What did not | Verdict |
|---|---|---|---|---|---|
| aws-with-tz-and-vpc (AWS, 1 page) | `iriusrisk/startleft/main/examples/visio/` | Example in the StartLeft project, Apache-2.0 | 27 shapes, 4 glued lines, AWS icons, boundaries | Layers | Good |
| Serverless-microservices-reference-architecture (2 pages) | `Azure-Samples/Serverless-microservices-reference-architecture/main/documentation/media/` | Microsoft sample; no licence found at the path tried | 287 shapes, 27 lines, captions | One caption still overlaps the lower edge of its icon here and there | Good |
| azure-iaas-ref-arch (1 page) | `timothywarner/azure-class-diagrams/master/` | Course diagrams, MIT | 397 shapes, 39 lines, 3 pictures | Layers, gradients, InfiniteLine geometry | Good |
| Architecture (5 pages) | `paolosalvatori/service-fabric-acs-kubernetes-multi-container-app/master/Visio/` | Sample project; no licence file found | 340 shapes, 224 lines, 84 pictures | Layers; very small lettering is hard to read at fit-to-view | Usable with touch-up |
| aks-baseline-architecture (2 pages) | `https://arch-center.azureedge.net/` | Azure Architecture Center download link; no licence on the file | 219 shapes, 10 lines, 1 picture | Small differences in line paths and wrapping | Good |
| hub-spoke-network-topology-architecture (8 pages) | same | same | 548 shapes, 36 lines, 11 pictures | Same | Good |
| web-app-services (8 pages) | same | same | 1,319 shapes, 50 lines, 8 pictures | Some line paths differ | Good |
| databases-get-started-diagram (2 pages) | same | same | 172 shapes, 4 lines, 2 pictures | An EMF/WMF logo is a dashed "Picture" box | Good |
| 60973 (network and rack, 4 pages) | `apache/poi/trunk/test-data/diagram/` | Apache POI test data, Apache-2.0 | 380 shapes, 14 lines | Cloud pictures are empty dashed boxes; crowded device labels overlap | Usable with touch-up |
| 60489 (use-case diagram) | same | same | 47 shapes, all text | Theme colours: figures and green ovals are white | Usable with touch-up |
| github260 (exported by Lucidchart) | same | same | 44 shapes, 20 lines | The legend's text is clipped | Usable with touch-up |
| testVISIO, test_text_extraction | same | same | All shapes and text | Theme colours: a blue title bar is white | Good |
| test1, test2, test3_house, test4_connectors, test7_with_connector, test_master | `dave-howard/vsdx/master/tests/` | Library test files, BSD 3-Clause | All shapes and lines | Shape data | Good |

## Stencils

| Sample | Source | Origin and licence | What came across | What did not | Verdict |
|---|---|---|---|---|---|
| Compute.vssx, Database.vssx (AWS) | `github.com/xavisan/AWS-Architecture-Icons_Visio_20190219` | 2019 AWS icons repackaged; no licence found | 58 and 24 shapes, names correct | Added shapes are outlines without the icon colours | Usable with touch-up |
| Visio Network Stencils 240522.vssx | `davidsudjiman/visio-network-stencils/main/` | CC0-1.0 | 21 shapes | Same | Usable with touch-up |
| Allied Telesis.vssx | `girlpunk/VisioStencils/master/` | No licence stated | 5 shapes | 13 masters have no outline that can be drawn and are left out | Poor |

For AWS icons, use the app's own AWS library rather than an old AWS stencil.

## Pictures of AWS architectures

| Sample | Source | Origin and licence | What came across | What did not | Verdict |
|---|---|---|---|---|---|
| Shopping cart | `aws-samples/aws-serverless-shopping-cart/master/images/architecture.png` | AWS sample, MIT-0 style | As saved (draw.io data inside): 17 icons, 18 lines | Nothing of note | Very good |
| E-commerce platform | `aws-samples/aws-serverless-ecommerce-platform/main/docs/images/architecture.png` | same | As saved: 30 icons, 10 boundaries, 47 lines | Nothing of note | Very good |
| VPC, private subnets; VPC, web and database | `https://docs.aws.amazon.com/images/vpc/latest/userguide/images/` | AWS documentation | As saved: 12 and 7 icons with their boundaries (no lines) | Some boundary titles are hidden under the boundaries inside; "S3 gateway" has no official icon | Usable with touch-up |
| The same four with the draw.io data removed | copies made for the test | as above | 7, 5, 6 and 1 icons; some boundaries and words | Most icons on the e-commerce and web/database pictures; lines are few or wrong | Poor (cart: usable with touch-up) |
| Airline booking | `aws-samples/aws-serverless-airline-booking/main/media/prototype-architecture.png` | AWS sample, MIT-0 style | 7 icons (1 wrong), some words | Many icons, most lines | Poor |
| Modern application workshop | `aws-samples/aws-modern-application-workshop/python/images/arch-diagram.png` | Apache-2.0 | Boxes, some lines and words | All icons | Poor |
| WordPress reference architecture (2017 icons) | `aws-samples/aws-refarch-wordpress/master/images/aws-refarch-wordpress-v20171026.jpeg` | © 2017 Amazon; no licence file at that path | Words and the side notes | The old icons (2 wrong matches) and nearly all lines | Poor |

## Pictures exported from Visio

A real PNG made with desktop Visio's *Export as picture* from a drawing with AWS stencils was **not
found**. These stand in for it: pictures published beside a `.vsdx`, SVG files saved by Visio and rendered
to PNG, a screenshot of Visio, and LibreOffice renders of the drawings above. **Treat this class as not
yet proven; a real export from a colleague is the test still to do.**

| Sample | Origin and licence | What came across | What did not | Verdict |
|---|---|---|---|---|
| Render of the AWS drawing above, two sizes (older AWS colours) | LibreOffice render; Apache-2.0 drawing | 3 of 5 icons, all 3 boundaries, all 4 lines, most words | The other 2 icons | Usable with touch-up |
| Render of a rack page (60973) | Apache-2.0 drawing | Rack outline, lines | Most detail | Poor |
| Picture beside azure-iaas-ref-arch (MIT) | Published with the drawing | Boxes, lines, much of the text | Icons (not AWS), many connections | Poor |
| Pictures beside the Service Fabric and serverless drawings | No licence found | Boxes, some text and lines | Icons (not AWS), many connections | Poor |
| Two Azure Architecture Center SVGs saved by Visio (`learn.microsoft.com/en-us/azure/architecture/`) | Microsoft documentation | Boundaries, captions | Icons (not AWS), most lines | Poor |
| Screenshot of Visio with an AWS diagram (`https://techcommunity.microsoft.com/blog/microsoft_365blog/sketch-your-aws-architecture-using-visio-for-the-web/1836236`) | Microsoft blog; no licence on the image | 5 icons | The program's own menus are read as dozens of text boxes. Crop screenshots first. | Poor |

Conversion took 4 to 8 seconds a picture. Without `assets/TAD/`, icons, boxes and lines are still found, no
words are read (they stay visible in the faded picture), and the report says so.

## Faults found and fixed

| Fault | Fix | Test |
|---|---|---|
| Lines vanished behind filled Visio shapes (3 of 4 on the AWS drawing) | A filled shape that lines cross, or that holds other things, is placed behind the lines; pictures on it stay visible | `tests/vsdx.test.ts`: "puts a filled shape that lines cross behind them" |
| Holes in icons were filled, giving blank white squares | Overlapping filled parts of one shape now cut holes, as in Visio | "cuts holes where filled parts of one shape overlap" |
| 3 pt lettering became 12 px and overlapped everything | Small sizes are kept (smallest 4 px) | "keeps small lettering small" |
| Lines flew off diagonally when the file's end points disagreed with its drawn path (Lucidchart) | The drawn path is used, and its corners are kept | "runs a connector where it is drawn" |
| Lines ended on a shape's caption instead of the shape | A line glued to a group goes to its largest drawn part | "glues a line meeting a captioned group to its drawing" |
| Captions pushed under an icon with blank lines were drawn across it | The blank lines are honoured | "puts a caption pushed down by blank lines" |
| Pictures: artwork read as giant junk text; oversized labels | Oversized scraps are dropped and label size is capped | `tests/image-read.test.ts`: "artwork read as huge lettering is dropped" |
| Pictures: icons in the older AWS colours (Visio stencils) were not recognised | Icon tiles are also matched by their white drawing, whatever the colour | "a tile is told by its white drawing" (the matching itself; tiles on filled boundaries were checked by hand) |

## Faults left open

| Fault | Why it is left |
|---|---|
| Visio **theme colours** are not read | Drawings normally store the colour values too; only a few test files showed the gap, and the theme mapping could not be verified well enough |
| Visio layers, gradients, shadows and shape data are not carried over; EMF/WMF pictures become labelled boxes | The app has no equivalent; the import report says so |
| Lines may take a slightly different path between their corners | The app routes lines itself |
| Stencil shapes lose their colours | Stencil import keeps outlines only |
| Boundary titles hidden under inner boundaries in some draw.io PNGs | Needs a change to draw.io import |
| Pictures: many icons missed, curved and branching lines missed, junk or doubled text, old (pre-2019) icons not known | A limit of reading a flat picture; further work should start from a real Visio export from a colleague |

## What to tell colleagues

1. Send the Visio file (`.vsdx`), not a picture of it.
2. After opening it, look over each page: captions, line ends, and any white shape that should be coloured.
3. If you only have a picture, send the original PNG at full size (not a screenshot). From draw.io, save
   the PNG with "include a copy of my diagram".
4. Keep the `assets/TAD/` folder beside the app, or words in pictures are not read.
5. Expect to redraw lines and replace some icons after converting a picture.
