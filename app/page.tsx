import { env } from "cloudflare:workers";
import { donationLink } from "@/lib/wall/donation";
import WallClient from "./wall-client";

function NortheasternMark() {
  return <span className="n-mark" aria-hidden="true"><img src="/art/neu-monogram.svg" alt="" draggable="false"/></span>;
}

const iconPaths = {
  wall: <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8 9v5m7-5v5M3 14h18m-9 0v6"/></>,
  chevron: <path d="m6 9 6 6 6-6"/>,
  layers: <><path d="m3 9 9-5 9 5-9 5Zm0 4 9 5 9-5m-18 4 9 5 9-5"/></>,
  user: <><circle cx="12" cy="8" r="3.3"/><path d="M5 20v-1a7 7 0 0 1 14 0v1"/></>,
  help: <><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8.5h.01"/></>,
  ticket: <><path d="M3 6h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4Zm12 1v2m0 2v2m0 2v2"/></>
};
function Icon({name}: {name: keyof typeof iconPaths}) {
  return <svg className="press-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{iconPaths[name]}</svg>;
}

function ProfileControls({press}: {press: boolean}) {
  const url = donationLink((env as typeof env & { WALL_DONATION_URL?: string }).WALL_DONATION_URL);
  return <div className="rail-top">
    <button type="button" id="profile-btn" className="profile-button" aria-label="Sign in">
      <span className="avatar" id="avatar"><Icon name="user"/><span id="avatar-initials"/></span>
      <span className="identity"><strong id="profile-name">Sign in</strong><small id="profile-id">ID: —</small></span>
    </button>
    <a id="admin-btn" className="wall-admin" href="/labs/activity.html#directory" hidden>Admin</a>
    <button type="button" id="notification-btn" className="wall-notification-button" aria-label="Comment inbox" title="Comment inbox" aria-haspopup="dialog" aria-controls="notification-dialog" aria-expanded="false" hidden>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 9a6 6 0 0 0-12 0c0 6-2.5 7-2.5 8.5h17C20.5 16 18 15 18 9ZM10 21h4"/></svg>
      <span id="notification-count" hidden aria-hidden="true"/>
    </button>
    <span id="notification-announcement" className="sr-ink-status" role="status" aria-live="polite" aria-atomic="true"/>
    <form method="get" className="wall-team-entry">
      <button type="submit" name="wallAccount" value="team" id="team-btn" className="wall-team-button" aria-haspopup="dialog">
        <span>Team</span><span id="team-invite-count" aria-hidden="true" hidden/>
      </button>
    </form>
    <button type="button" id="guide-btn" className="guide-button" aria-label="How to use the wall" title="How to use the wall">{press ? <Icon name="help"/> : <span aria-hidden="true">i</span>}</button>
    {url && <a className="wall-donate" href={url} target="_blank" rel="noopener noreferrer" aria-label="Donate to support the wall (opens in a new tab)">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="M20.2 5.7a4.8 4.8 0 0 0-6.8 0L12 7.1l-1.4-1.4a4.8 4.8 0 0 0-6.8 6.8L12 21l8.2-8.5a4.8 4.8 0 0 0 0-6.8Z"/></svg>
      Donate
    </a>}
  </div>;
}

function ToolIcon({kind}: {kind: string}) {
  return <svg className="tool-icon" viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {kind === "text" ? <path d="M4 10V6h17v4m-8.5-4v20m-4 0h8M22 15h7m-3.5 0v12m-2.5 0h5"/>
     : kind === "draw" ? <path d="M13 19C17 13 24 6 28 4c-.4 5-6 12-12 18zM13 19c-6-1-4 7-10 7 7 4 15 1 13-4z"/>
     : <path d="M6 3h13l6 6v20H6ZM19 3v7h6m-15 5h11m-11 5h9"/>}
  </svg>;
}
const tools = [["text","Add text"],["draw","Draw"],["pdf","Upload file"]];
function PressTools({press, embedded = !press}: {press: boolean; embedded?: boolean}) {
  return <div className="tool-section">
    <div id="tool-rack" className="tool-rack" role="group" aria-label="Create a post">
      {tools.map(([kind,label]) => <button type="button" className="tool" data-tool={kind} key={kind} aria-label={label} title={label} aria-expanded="false" aria-controls="editor-panel">
        <span className="tool-glyph"><ToolIcon kind={kind}/></span><span className="tool-label">{label}</span>
        {press && <span className="short-label" aria-hidden="true">{kind === "text" ? "Text" : kind === "pdf" ? "Upload" : "Draw"}</span>}
      </button>)}
      {embedded && <div id="editor-panel" hidden/>}
    </div>
  </div>;
}
function InkTank({press}: {press: boolean}) {
  return <button type="button" id="tank-info" className="bottle-button" aria-label="Open Bottle collection" aria-haspopup="dialog">
    <span id="tank-drawing" aria-hidden="true"/>
    {!press && <span id="tank-caption" className="collection-caption" aria-hidden="true" hidden>Preview tanks</span>}
    {press && <strong id="ink-reading">Bottles</strong>}
    <span id="ink-status" className="sr-ink-status" role="status" aria-live="polite" aria-atomic="true"/>
  </button>;
}
function Invite({press}: {press: boolean}) {
  return <button type="button" id="invite-ticket" className="invite-stub" aria-label="Invite a friend for a +50 Ink ticket" aria-haspopup="dialog" title="Invite a friend for +50 Ink">
    {press ? <><Icon name="ticket"/><span className="invite-amount">+50 Ink</span></> : <span className="stub-paper"><b>+50</b><span>Ink</span></span>}
    <span id="invite-ticket-count" aria-hidden="true" hidden/>
  </button>;
}
function Husky({press}: {press:boolean}) {
  return <button type="button" id="mascot-btn" className="mascot-peek" aria-label="Daily check-in with the campus husky">
    <span className="husky-emerge"><span className="hoodie-husky" aria-hidden="true"/></span>{press && <><span className="action-label">Daily check-in</span><span className="short-label">Check-in</span></>}
  </button>;
}
function BoardTitle({press}: {press: boolean}) {
  if (press) return <h1 className="press-heading" id="wall-name">
    <button id="browse-walls" className="board-switch" type="button" aria-label="Choose a wall. Current wall: Main board" title="Choose a campus wall" aria-haspopup="dialog" aria-expanded="false">
      <span id="board-name">Main board</span><Icon name="chevron"/>
    </button>
  </h1>;
  return <header className="wall-sign">
    <NortheasternMark/>
    <div className="sign-copy">
      <h1 id="wall-name"><span>Northeastern</span><span id="board-name">Main Board</span></h1>
      <div className="board-meta" id="board-meta" hidden><a id="board-home" href="/">Main board</a><span id="board-building"/></div>
    </div>
  </header>;
}
function MapButton() {
  return <button type="button" id="map-btn" className="map-dock" aria-label="Open campus map" aria-expanded="false"><span data-mini-map=""/></button>;
}
function MapSlot() {
  return <div className="map-slot"><MapButton/><span className="map-caption" aria-hidden="true"><span>Campus </span>map</span></div>;
}
function Board({press, dockMap=false}: {press: boolean; dockMap?: boolean}) {
  return <section className="wall-side" aria-labelledby="wall-name">
    <div className="wall-plane">
      <div id="wall-canvas" className="wall-canvas"/>
      {press ? <div className="wall-sign press-wall-imprint" aria-hidden="true">
        <NortheasternMark/><div className="sign-copy"><span>Northeastern</span><strong data-sheet-title="">Main Board</strong></div>
      </div> : <BoardTitle press={false}/>}
    </div>
    {!dockMap && <MapButton/>}
  </section>;
}
function WallWorkspace() {
  return <>
    <header className="masthead">
      <a href="/" id="board-home" className="brand" aria-label="Husky Wall main board"><NortheasternMark/><span>Husky Wall</span></a>
      <BoardTitle press/><ProfileControls press/>
    </header>
    <div className="board-layout">
      <aside className="side-rail" aria-label="Board tools"><PressTools press/><InkTank press/></aside>
      <div className="board-stage"><Board press/><div id="editor-panel" hidden/></div>
      <footer className="sheet-footer">
        <span className="board-status"><Icon name="layers"/><span id="mark-count" role="status">Loading posts…</span></span>
        <div className="sheet-actions"><Husky press/><Invite press/></div>
      </footer>
    </div>
  </>;
}
type Query = Promise<Record<string,string|string[]|undefined>>;
export default async function Home({searchParams}: {searchParams: Query}) {
  const query = await searchParams;
  const design = String(query?.design ?? "ink");
  const press = design === "press";
  const study = query?.study === "1" || query?.["type-study"] === "1" || query?.review === "material";
  const studio = !study && !press && !["sketch","plan"].includes(design);
  const mapLayout = studio ? (query.mapLayout === "split" || query.mapLayout === "strip" ? query.mapLayout : "rail") : undefined;
  const dock = studio ? (typeof query.dock === "string" && ["flank","tuck","peek"].includes(query.dock) ? query.dock : "tuck") : undefined;
  return <>
    {["wall","vessel","map","editor","account","team-composition","tour","comments","husky","surfaces","donation",...(press || studio ? ["ads-tokens",press ? "press" : "studio"] : []),...(studio ? ["dock-layouts","map-layouts"] : [])].map(sheet=><link key={sheet} rel="stylesheet" href={"/"+sheet+".css"}/>)}
    <main className="workspace" id="wall-app" data-wall="main" data-edition={press ? "press" : "study"} data-studio={studio ? "" : undefined} data-dock={dock} data-map-layout={mapLayout}>
      {press ? <WallWorkspace/> : <>
        <div className="board-layout">
          <Board press={false} dockMap={!!mapLayout}/>
          <aside className="side-rail" aria-label="Board tools">
            <ProfileControls press={false}/><PressTools press={false} embedded={!studio}/>
            {studio && <div id="editor-panel" hidden/>}
            {mapLayout && mapLayout!=="strip" && <MapSlot/>}
            <div className="ink-dock">
              {studio ? <>
                <div className="dock-objects"><InkTank press={false}/><Invite press={false}/>{dock !== "tuck" && <Husky press={false}/>}</div>
                <section id="team-tank" aria-label="Team Ink" hidden>
                  <div id="team-bottles" className="tank-composition" role="group" aria-label="Your team's ink tanks"/>
                  <small id="team-draft" hidden/>
                  <span id="team-status" className="sr-ink-status" role="status" aria-live="polite" aria-atomic="true"/>
                </section>
              </> : <><InkTank press={false}/><Invite press={false}/></>}
            </div>
          </aside>
        </div>
        {mapLayout==="strip" && <MapSlot/>}
        {(!studio || dock === "tuck") && <Husky press={false}/>}
      </>}
      <div id="type-switch" className="type-switch" role="group" aria-label="墙面字体试样" hidden>
        <button type="button" data-letter="poster" aria-pressed="true">海报体</button><button type="button" data-letter="journal" aria-pressed="false">校刊体</button>
      </div>
    </main>
    <dialog id="account-dialog" className="app-dialog" aria-labelledby="dialog-title"><div id="dialog-body"/></dialog>
    <dialog id="notification-dialog" className="app-dialog" aria-labelledby="notification-title">
      <header><h2 id="notification-title">Comment inbox</h2><button type="button" className="notification-close" aria-label="Close comment inbox">×</button></header>
      <div className="notification-scroll"><ol className="notification-list"/></div>
      <p className="notification-state" role="status"/><button type="button" className="notification-more" hidden>Load more</button>
    </dialog>
    <dialog id="comment-dialog" className="app-dialog" aria-labelledby="comment-title"/>
    <div className="toast" id="toast" role="status"/><WallClient/>
  </>;
}
