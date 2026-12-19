import { CHANNELS } from "../../shared/channels.ts";
import type { Asset, CopyContent, FormContent, Plan } from "../../shared/types.ts";

/** Roughly how each asset looks where people will meet it. */
export function Preview({ asset, content, plan }: { asset: Asset; content: Asset["content"]; plan: Plan }) {
  const src = `/api/assets/${asset.id}/artwork.svg?v=${asset.version}`;
  const hasArt = asset.type === "landing_page" || asset.type === "brochure" || (asset.type === "ad" && !!CHANNELS[asset.channel!].art);
  return (
    <section className={`preview ${asset.channel ?? asset.type}`} aria-label="Preview">
      {asset.type === "form" ? <FormPreview form={content as FormContent} /> : <Copy asset={asset} c={content as CopyContent} src={src} alt={`Campaign artwork for ${plan.brief.title}`} />}
      {hasArt && <p className="art-link"><a href={src} download={`${(asset.channel ?? asset.type).replace("_", "-")}.svg`}>Download artwork</a></p>}
    </section>
  );
}

const Sender = ({ note }: { note: string }) => (
  <div className="sender"><svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="16" fill="#3B2A8C" /><path d="M11 9l13 7-13 7z" fill="#FFC53D" /></svg><p><strong>Connected University</strong><br />{note}</p></div>
);

function Copy({ asset, c, src, alt }: { asset: Asset; c: CopyContent; src: string; alt: string }) {
  const art = <img src={src} alt={asset.channel === "organic" ? c.altText : alt} />;
  if (asset.type === "landing_page") {
    return <article className="mock landing">{art}<div><h3>{c.headline}</h3><p className="lead">{c.subheadline}</p><p className="pre">{c.body}</p><ul><li>{c.point1}</li><li>{c.point2}</li><li>{c.point3}</li></ul><span className="mock-button">{c.cta}</span><p className="small">{c.disclaimer}</p></div></article>;
  }
  if (asset.type === "brochure") {
    return <article className="mock brochure">{art}<div><h3>{c.title}</h3><p className="lead">{c.intro}</p>{[1, 2, 3].map((n) => <section key={n}><h4>{c[`section${n}Title`]}</h4><p>{c[`section${n}`]}</p></section>)}<p className="offer"><strong>{c.offer}</strong><br />{c.eligibility}</p><span className="mock-button">{c.cta}</span></div></article>;
  }
  switch (asset.channel) {
    case "google_search":
      return <article className="mock google"><p className="small"><strong>Sponsored</strong><br />connected.example.edu/events</p><h3>{c.headline1} | {c.headline2} | {c.headline3}</h3><p>{c.description1} {c.description2}</p></article>;
    case "meta":
      return <article className="mock post"><Sender note="Sponsored" /><p>{c.primaryText}</p>{art}<footer><div><strong>{c.headline}</strong><br />{c.description}</div><span className="mock-button quiet">Sign up</span></footer></article>;
    case "linkedin":
      return <article className="mock post"><Sender note="Promoted" /><p>{c.introText}</p>{art}<footer><strong>{c.headline}</strong><span className="mock-button quiet">Register</span></footer></article>;
    case "retargeting":
      return <article className="mock post">{art}<footer><div><strong>{c.longHeadline}</strong><br />{c.description}</div></footer></article>;
    case "organic":
      return <article className="mock post"><Sender note="Just now" />{art}<p className="pre">{c.caption}</p></article>;
    default:
      return <article className="mock mail"><header><strong>{c.subject}</strong><p className="small">{c.preheader}</p><p className="small">From Connected University, admissions@connected.example.edu</p></header>{art}<p className="pre">{c.body}</p><span className="mock-button">{c.cta}</span></article>;
  }
}

function FormPreview({ form }: { form: FormContent }) {
  return (
    <article className="mock form" inert>
      <h3>{form.title}</h3><p>{form.intro}</p>
      {form.fields.map((f) => f.type === "checkbox"
        ? <label key={f.id} className="check"><input type="checkbox" tabIndex={-1} /> <span>{f.label}</span></label>
        : <label key={f.id}>{f.label}{!f.required && <span className="muted"> (optional)</span>}{f.type === "select" ? <select tabIndex={-1}><option>Choose one</option></select> : <input type={f.type} tabIndex={-1} />}</label>)}
      <span className="mock-button">{form.submitLabel}</span>
    </article>
  );
}
