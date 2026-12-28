/**
 * Version history shown under "What's new" (bottom right of the app).
 *
 * Add an entry at the TOP for every change that users can notice, and set the same version in
 * package.json (a test checks they match). Write for users, not developers: what they can now do,
 * or what no longer goes wrong.
 */
export interface Release {
  version: string;
  date: string;
  title: string;
  /** New features. */
  added?: string[];
  /** Existing features that work better. */
  improved?: string[];
  /** Bugs fixed. */
  fixed?: string[];
}

export const CHANGELOG: Release[] = [
  {
    version: '1.35.0',
    date: '2026-12-28',
    title: 'Paste a picture with Ctrl+V',
    added: [
      'Copy a picture, a slide or shapes in PowerPoint or another program and press Ctrl+V in the workspace: it opens like a picture file, to convert into a diagram or use as a background. No need to save the picture first.',
      'BMP, GIF and WebP pictures can now be opened and pasted, as well as PNG and JPG.',
    ],
    fixed: [
      'Opening a picture while an empty password-protected diagram was showing could replace that diagram. It now opens in a new tab.',
    ],
  },
  {
    version: '1.34.1',
    date: '2026-12-28',
    title: 'Tidier SharePoint folder',
    fixed: [
      'The SharePoint assets folder held two build files the page never uses. It now holds only the TAD folder.',
    ],
  },
  {
    version: '1.34.0',
    date: '2026-12-28',
    title: 'Layered drawings from Visio convert far better',
    improved: [
      'Pictures of layered box drawings, as Visio exports them, now convert almost completely: every box and container with its fill colour and nesting, bold titles and multi-line labels, and dotted lines with their corners, arrowheads and captions.',
      'Text in such pictures is read line by line at four times the size, which reads small lettering much more reliably.',
      'Container titles can sit centred at the top, and a line label can sit anywhere along its line and run over several lines.',
      'When the words could not be read, the picture underneath stays at full strength so they remain readable.',
    ],
  },
  {
    version: '1.33.1',
    date: '2026-12-28',
    title: 'Add-on folder is assets/TAD',
    fixed: [
      'The page now looks for its add-on folder in assets/TAD (with an s) beside TAD.aspx, the name used on SharePoint. With the folder under the old name, the words in a converted picture were not read.',
    ],
  },
  {
    version: '1.33.0',
    date: '2026-12-28',
    title: 'Line colour, thickness and dots',
    added: [
      'Give a line a colour (ten swatches or any colour) and a thickness from 0.5 to 6. The arrowhead takes the colour and grows with the thickness.',
      'Lines can be dotted as well as dashed.',
      'Style several selected lines at once. A new line you draw starts with the style you last used; Reset in the diagram panel goes back to the plain line.',
    ],
    improved: ['Line styles are kept in every export, in Visio files both ways, in draw.io imports, and are picked up from converted pictures.'],
  },
  {
    version: '1.32.0',
    date: '2026-12-28',
    title: 'Importing, tested on real files',
    improved: [
      'Tested on 19 real Visio drawings, 4 stencils and published AWS and Visio pictures; the results and what to expect are in docs/ACCEPTANCE-TEST.md.',
      'Visio lines keep the corners stored in the file.',
      'Older-style AWS icons are recognised in pictures.',
    ],
    fixed: [
      'Visio: lines no longer hide behind filled shapes, connector ends no longer fly off, lines attach to the shape instead of its caption, very small text keeps its size, and captions are no longer drawn over their icon.',
      'Pictures: holes in icons are no longer filled white, and giant or junk text is no longer created.',
    ],
  },
  {
    version: '1.31.0',
    date: '2026-12-28',
    title: 'Pictures become diagrams',
    added: [
      'Try converting image now also finds rectangles, rounded rectangles, ellipses, diamonds and boundaries, with their colours, and nests what is inside a boundary.',
      'Lines are followed around corners, with arrowheads at either end and dashed lines, between any recognised items.',
      'With the add-on folder beside TAD.aspx, the words in the picture are read and become the labels of icons, shapes, lines and boundaries.',
      'The original picture stays underneath, faded and locked, so nothing is lost. Remove it from its properties when you are done.',
    ],
    improved: [
      'AWS icons are recognised in pictures that were scaled or saved as JPEG.',
      'Converting shows its progress and can be cancelled; the summary counts what was recognised.',
    ],
    fixed: ['On a plain-http page such as SharePoint, placing a background picture, importing pictures from draw.io or Visio and adding custom icons no longer fail.'],
  },
  {
    version: '1.30.0',
    date: '2026-12-28',
    title: 'TAD.aspx and an add-on folder for SharePoint',
    added: [
      'The SharePoint page is now called TAD.aspx. Upload the asset folder that comes with it to the same place: the page loads larger features from asset/TAD/ when they are needed, and checks every file before using it.',
      'First add-on: text recognition, which the coming picture import uses to read the words in a picture.',
    ],
    improved: ['The page still works alone, without the folder, and never contacts any site but its own.'],
  },
  {
    version: '1.29.0',
    date: '2026-12-28',
    title: 'Open and save Visio drawings',
    added: [
      'Open / Import reads Visio drawings (.vsdx). Each shape is drawn from the outline stored in your file, with its text, colours and lines; every page opens in its own tab.',
      'The shapes of an opened Visio file appear in the Shapes tab under "From this file", so you can add more of them. They are saved with the diagram.',
      'Opening a Visio stencil (.vssx) adds its shapes to the diagram you are working on.',
      'Export > Visio (.vsdx) saves the diagram for Visio, with shapes that can be resized and lines attached at both ends.',
    ],
    improved: [
      'Older Visio files (.vsd, .vss) are answered with how to save them in the newer format.',
      'Visio themes, gradients and shadows are not reproduced: themed shapes come in with plain colours. AWS icons go to Visio as pictures.',
    ],
  },
  {
    version: '1.28.0',
    date: '2026-12-28',
    title: 'Drawing shapes, as in Visio',
    added: [
      'A Shapes tab with 55 general shapes: basic shapes (diamond, triangle, hexagon, cylinder, cloud, callout and more), block arrows and the standard flowchart set (process, decision, document, data, start/end and more). Search also finds them by the names Visio uses.',
      'Shapes take a dashed outline, an outline thickness, bold text and text alignment, and can be changed to another shape in the properties panel.',
      'draw.io files keep their diamonds, cylinders, clouds, documents and flowchart shapes instead of turning into rectangles.',
    ],
    improved: ['Lines stop on the outline of a diamond, ellipse, triangle or similar shape, not on its invisible box.'],
  },
  {
    version: '1.27.0',
    date: '2026-12-28',
    title: 'Rename in place, and tabs you can rearrange',
    added: [
      'Double-click a shape or a line to type its label right on the canvas. Enter keeps it, Esc cancels.',
      'Double-click a tab to rename the diagram.',
      'Drag a tab sideways to reorder the tabs; the order is kept after a reload.',
    ],
    improved: ['The blue square in the middle of a line adds a bend only when dragged, so a click on it no longer bends the line.'],
    fixed: ['Selecting a boundary from a file that gave it no style no longer breaks the properties panel.'],
  },
  {
    version: '1.26.0',
    date: '2026-12-28',
    title: 'Arrange faster',
    added: [
      'Align several selected shapes (left, centre, right, top, middle, bottom) and space them evenly, from the properties panel.',
      'Bring to front and send to back for one or several shapes, also with Ctrl+] and Ctrl+[.',
      'Zoom with Ctrl and +, - or 0 (fit).',
      'A ? button (or the ? key) lists every keyboard and mouse shortcut.',
    ],
  },
  {
    version: '1.25.0',
    date: '2026-12-28',
    title: "Don't lose work",
    added: [
      'The browser asks before you close or reload the window while a tab has unsaved changes.',
      'Ctrl+S (Cmd+S on a Mac) saves the diagram.',
      'Open / Import and drag-and-drop take several files at once; each opens in its own tab.',
    ],
    improved: ['Undo uses far less memory with large pictures: each picture is kept once instead of once per undo step.'],
    fixed: [
      'Two windows of the app on the same site no longer overwrite each other\'s autosaved tabs. The first window autosaves; a second one says so in the status bar and takes over, keeping both windows\' tabs, when the first closes.',
    ],
  },
  {
    version: '1.24.0',
    date: '2026-12-16',
    title: 'Lines go straight to their target by default',
    improved: [
      'Right-angled lines now go directly to their target, through other shapes if they are in the way, so you choose where each one goes: bend it by hand where you want it.',
      'Tick “Route lines around shapes” in the diagram panel (nothing selected) to have every line find its own way around shapes, as before.',
      'One line can be set on its own to go around or through shapes, in its Line menu.',
    ],
  },
  {
    version: '1.23.0',
    date: '2026-12-16',
    title: 'Works as a SharePoint page',
    added: ['A copy named AWS-Architecture-Builder.aspx (in the app folder, under SharePoint) to upload to a SharePoint document library and open in the browser.'],
    fixed: [
      'The app no longer stays blank when a server (such as SharePoint) declares a different character encoding: the file is now plain ASCII.',
      'Browsers that cannot run the app, such as Internet Explorer, now show a message saying to use Edge or Chrome instead of a blank page.',
    ],
  },
  {
    version: '1.22.0',
    date: '2026-12-16',
    title: 'Save keeps the file name',
    improved: [
      'Save uses the name of the file you opened (for example “My Team Diagram.json”), instead of a name made from the diagram title. Exports use the same name with .svg, .png or .html.',
      'A draw.io file or picture keeps its name when saved, as a diagram file (team-sample.drawio is saved as team-sample.awsarch.json).',
      'Each tab remembers its file name, also after the app is reopened.',
    ],
  },
  {
    version: '1.21.0',
    date: '2026-12-16',
    title: 'Tabs: several diagrams at once',
    added: [
      'Open several diagrams in one browser window, each in its own tab above the canvas. New and the + button start a new diagram in a new tab; Open / Import opens files in a new tab.',
      'Each tab keeps its own drawing, undo history, zoom and password unlock. All tabs come back when you reopen the app.',
      'A dot on a tab marks changes not yet saved to a file, and closing such a tab asks first. Middle-click also closes a tab.',
    ],
    improved: ['Icon library updates check the icons used in every open tab.'],
  },
  {
    version: '1.20.0',
    date: '2026-12-16',
    title: "What's new",
    added: ["This What's new panel (bottom right), listing every version with its new features and fixes. A dot marks it when there is something you have not seen yet."],
  },
  {
    version: '1.19.0',
    date: '2026-12-16',
    title: 'Edit password',
    added: [
      'Password… in the toolbar gives a diagram an edit password. Anyone can open the saved file and view, copy or export it; editing needs “Unlock to edit” and the password.',
      'The app warns you if a protected file was changed outside it without the password.',
    ],
  },
  {
    version: '1.18.0',
    date: '2026-12-14',
    title: 'Two-way arrows and four-side connection handles',
    added: [
      'Arrowheads at the start, the end, both ends or neither. draw.io arrow settings are imported.',
      'A selected shape shows a connection handle on each side: drag from the side you want the line to leave.',
    ],
  },
  {
    version: '1.17.0',
    date: '2026-12-14',
    title: 'VPC Lattice and networking symbols',
    added: ['A VPC Lattice library tab: the official logo, the service network boundary and 17 resource shapes, each marked SHAPE.'],
    improved: ['Clearer pictorial shapes for the other networking stand-ins. Existing diagrams keep working.'],
  },
  {
    version: '1.16.0',
    date: '2026-12-14',
    title: 'Copy and paste',
    added: ['Copy and paste selected items within a diagram or between browser tabs, with their contents, connections and artwork. Paste can be undone.'],
  },
  {
    version: '1.15.0',
    date: '2026-12-14',
    title: 'Smooth dragging on big diagrams',
    improved: ['On big diagrams only the lines near what you drag move until you let go: a drag frame takes about 40 ms instead of about 1 s with 300 lines.'],
  },
  {
    version: '1.14.0',
    date: '2026-12-14',
    title: 'Rectangle selection',
    added: ['Shift- or Ctrl-drag on empty canvas to select everything inside a rectangle.'],
  },
  {
    version: '1.13.0',
    date: '2026-12-14',
    title: 'Choose where a line attaches',
    added: [
      'Drag the diamond at the end of a selected line to pin it to another side, reconnect it to another shape, or leave the end free. Double-click to unpin.',
      'Leaves from and Arrives at menus in the line properties. draw.io attachment points are imported.',
    ],
    fixed: ['Grabbing a line end again right after a drag no longer counts as a double-click.'],
  },
  {
    version: '1.12.0',
    date: '2026-12-14',
    title: 'Servers & Clients',
    added: ['A Servers & Clients tab with 22 generic symbols such as web servers, virtual machines, public clients and gateways.'],
  },
  {
    version: '1.11.0',
    date: '2026-12-14',
    title: 'Editable diagrams from pictures',
    added: ['Opening a PNG or JPEG of a diagram can find AWS icons and arrows in it and turn them into an editable diagram, after you review the matches.'],
  },
  {
    version: '1.10.0',
    date: '2026-12-14',
    title: 'draw.io PNG import',
    fixed: ['PNGs exported by older draw.io versions, and PNGs with unusual metadata, now import as editable diagrams.'],
    improved: ['A PNG without diagram data explains how to export an editable copy before placing it as a background.'],
  },
  {
    version: '1.9.0',
    date: '2026-12-14',
    title: 'Saving and editing fixes',
    improved: ['Autosave keeps larger diagrams and tells you when it fails, so you can save by hand.'],
    fixed: [
      'Removing a custom icon from the library no longer removes its artwork from diagrams.',
      'New and Open no longer leave a stale redo history.',
      'Duplicated connections keep their bends.',
      'draw.io self-loops and lines with free ends are imported and survive saving.',
    ],
  },
  {
    version: '1.8.0',
    date: '2026-12-14',
    title: 'Numbered steps for walkthroughs (TRA)',
    added: [
      'Numbered badges with a description and an arrow to their component. They follow the component and can be re-aimed with the mouse.',
      'A steps legend that keeps itself up to date, renumbering and per-step colours.',
    ],
  },
  {
    version: '1.7.0',
    date: '2026-12-14',
    title: 'Faster, more reliable line routing',
    improved: ['Routing 300 lines among 200 icons went from 211 s to about 2 s.'],
    fixed: [
      'Lines sometimes gave up and were drawn straight through other shapes.',
      'Lines could run through icon labels wider than their icon, or back through their own end shapes.',
      'Bend points could vanish from a line, leaving no handle to drag.',
    ],
  },
  {
    version: '1.6.0',
    date: '2026-12-14',
    title: 'Lines route around shapes',
    added: [
      'Lines route around icons, labels and boundary titles with right angles, and re-route as you drag.',
      'Add, move and remove bends by hand; switch any line, or all of them, between right-angled and straight.',
    ],
  },
  {
    version: '1.5.0',
    date: '2026-12-14',
    title: 'Better draw.io matching',
    fixed: ['Real draw.io files, which store internal shape names, now match the right AWS icons (97% of shapes).'],
  },
  {
    version: '1.4.0',
    date: '2026-12-14',
    title: 'draw.io import',
    added: [
      'Open draw.io files (.drawio, .xml, and PNG or SVG exports with the diagram embedded) as editable diagrams, with an import report.',
      'Plain pictures are placed as a locked background to trace over.',
    ],
  },
  {
    version: '1.3.0',
    date: '2026-12-14',
    title: 'Portable app',
    added: ['A ready-to-use app folder: double-click AWS Architecture Builder.html to run it offline.'],
  },
  {
    version: '1.0.0',
    date: '2026-12-14',
    title: 'First version',
    added: [
      'Offline AWS architecture diagram editor with all 809 official AWS icons.',
      'Boundaries, connections, labels, undo and redo; save, open, and export to SVG, PNG and HTML.',
      'Offline icon library updates from the official AWS package.',
    ],
  },
];

export const APP_VERSION = CHANGELOG[0].version;
