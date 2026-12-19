import { useState } from "react";
import { CHANNELS } from "../../shared/channels.ts";
import { assetName, charCount, checkAsset, fieldsFor } from "../../shared/checks.ts";
import type { Asset, CopyContent, FormContent, FormField, Issue } from "../../shared/types.ts";
import { api, type PlanView } from "./api.ts";
import type { Run } from "./Brief.tsx";
import { Preview } from "./Preview.tsx";

export function DraftsStep({ plan, run, busy }: { plan: PlanView; run: Run; busy: string }) {
  const [openId, setOpenId] = useState("");
  const open = (id: string) => { setOpenId(id); scrollTo(0, 0); };
  // Unsaved edits, kept per asset so switching between drafts doesn't lose them.
  const [edits, setEdits] = useState<Record<string, { version: number; content: Asset["content"] }>>({});

  if (!plan.assets.length) {
    return <section className="empty"><h2>No drafts yet</h2><p>The plan is approved. Next, write the copy, landing page and form.</p>
      <button className="button primary" disabled={!!busy} onClick={() => run("drafts", () => api("POST", `/plans/${plan.id}/drafts`))}>{busy === "drafts" ? "Writing drafts…" : "Write drafts"}</button></section>;
  }
  const asset = plan.assets.find((a) => a.id === openId) ?? plan.assets.find((a) => a.status === "draft") ?? plan.assets[0];
  const contentOf = (a: Asset) => (edits[a.id]?.version === a.version ? edits[a.id].content : a.content);
  const isDirty = (a: Asset) => JSON.stringify(contentOf(a)) !== JSON.stringify(a.content);
  const content = contentOf(asset);
  const dirty = isDirty(asset);
  const issues = checkAsset({ ...asset, content });
  const live = plan.status === "launched";
  const approved = plan.assets.filter((a) => a.status === "approved").length;
  const change = (next: Asset["content"]) => { setOpenId(asset.id); setEdits((e) => ({ ...e, [asset.id]: { version: asset.version, content: next } })); };
  const discard = () => setEdits(({ [asset.id]: _, ...rest }) => rest);
  const act = (label: string, work: () => Promise<PlanView>) => { setOpenId(asset.id); return run(label, work); };
  const approve = async () => {
    const ok = await act("approve", () => api("POST", `/assets/${asset.id}/approve`, { version: asset.version }));
    const next = plan.assets.find((a) => a.status === "draft" && a.id !== asset.id);
    if (ok && next) open(next.id);
  };

  return (
    <div className="drafts">
      <nav aria-label="Drafts">
        <p>{approved} of {plan.assets.length} approved</p>
        <ul>
          {plan.assets.map((a) => {
            const blocked = checkAsset({ ...a, content: contentOf(a) }).length > 0;
            const state = isDirty(a) ? "Unsaved edits" : a.status === "approved" ? "Approved" : blocked ? "Blocked" : "To review";
            return <li key={a.id}><button aria-current={a.id === asset.id} onClick={() => open(a.id)}>{assetName(a)}<span className={`state ${state.split(" ")[0].toLowerCase()}`}>{state}</span></button></li>;
          })}
        </ul>
        {approved === plan.assets.length && !live && <a className="button primary" href={`#/plan/${plan.id}/launch`}>Continue to launch</a>}
      </nav>

      <div className="editor">
        <Preview asset={asset} content={content} plan={plan} />

        <section className="panel" aria-label={`Edit ${assetName(asset)}`}>
          <header><h2>{assetName(asset)}</h2><p className="muted">Version {asset.version}. Written by {asset.generatedBy.toLowerCase().startsWith("templates") ? asset.generatedBy.toLowerCase() : asset.generatedBy}.{asset.approvedBy && ` Approved by ${asset.approvedBy}.`}</p></header>
          {issues.length > 0 && <div className="issues" role="status"><strong>Fix {issues.length === 1 ? "this" : `these ${issues.length}`} before approving</strong><ul>{issues.map((i, n) => <li key={n}>{i.message}</li>)}</ul></div>}
          <fieldset disabled={live || !!busy} className="plain">
            {asset.type === "form" ? <FormEditor form={content as FormContent} issues={issues} onChange={change} /> : <CopyEditor asset={asset} copy={content as CopyContent} issues={issues} onChange={change} />}
          </fieldset>
          {!live && (
            <div className="actions">
              {dirty
                ? <><button className="button primary" disabled={!!busy} onClick={() => act("save", () => api("PUT", `/assets/${asset.id}`, { version: asset.version, content }))}>Save changes</button><button className="button" onClick={discard}>Discard</button>{asset.status === "approved" && <span className="muted">Saving removes the approval.</span>}</>
                : <>{asset.status === "draft" && <button className="button primary" disabled={!!busy || issues.length > 0} onClick={approve}>Approve</button>}
                  <button className="button" disabled={!!busy} onClick={() => act("regenerate", () => api("POST", `/assets/${asset.id}/regenerate`, { version: asset.version }))}>{busy === "regenerate" ? "Rewriting…" : "Regenerate"}</button>
                  {asset.status === "approved" && <span className="muted">Regenerating removes the approval.</span>}</>}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function CopyEditor({ asset, copy, issues, onChange }: { asset: Asset; copy: CopyContent; issues: Issue[]; onChange: (c: CopyContent) => void }) {
  return <>{fieldsFor(asset).map((f) => {
    const count = charCount(copy[f.key]);
    const props = { value: copy[f.key], "aria-invalid": issues.some((i) => i.field === f.key), onChange: (e: { target: { value: string } }) => onChange({ ...copy, [f.key]: e.target.value }) };
    return <label className="field" key={f.key}><span>{f.label}<b className={count > f.max ? "short" : ""}>{count} of {f.max}</b></span>{f.long ? <textarea rows={Math.min(12, Math.max(2, Math.ceil(f.max / 70)))} {...props} /> : <input {...props} />}</label>;
  })}{asset.type === "ad" && <p className="hint">Limits are set for {CHANNELS[asset.channel!].label}.</p>}</>;
}

const CONSENT: FormField = { id: "email_consent", label: "Yes, Connected University may email me about this event and my application. I can unsubscribe at any time.", type: "checkbox", required: false, purpose: "email_consent" };

function FormEditor({ form, issues, onChange }: { form: FormContent; issues: Issue[]; onChange: (f: FormContent) => void }) {
  const text = (key: "title" | "intro" | "submitLabel" | "thankYou", label: string) => <label className="field"><span>{label}</span><input value={form[key]} aria-invalid={issues.some((i) => i.field === key)} onChange={(e) => onChange({ ...form, [key]: e.target.value })} /></label>;
  const setField = (id: string, patch: Partial<FormField>) => onChange({ ...form, fields: form.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)) });
  const add = (f: FormField) => onChange({ ...form, fields: [...form.fields, f] });
  const newId = () => { let n = form.fields.length + 1; while (form.fields.some((f) => f.id === `field_${n}`)) n++; return `field_${n}`; };
  return (
    <>
      {text("title", "Title")}{text("intro", "Intro")}{text("submitLabel", "Button")}{text("thankYou", "Thank-you message")}
      <h3>Fields</h3>
      <ul className="form-fields">
        {form.fields.map((f) => (
          <li key={f.id}>
            <input aria-label="Field label" value={f.label} aria-invalid={issues.some((i) => i.field === `field:${f.id}`)} onChange={(e) => setField(f.id, { label: e.target.value })} />
            <span className="muted">{f.purpose ? "Email consent" : { text: "Text", email: "Email", tel: "Phone", select: "Choice", checkbox: "Checkbox" }[f.type]}</span>
            {f.purpose ? <span className="muted">Unticked by default</span> : <label><input type="checkbox" checked={f.required} onChange={(e) => setField(f.id, { required: e.target.checked })} /> Required</label>}
            <button type="button" className="link" onClick={() => onChange({ ...form, fields: form.fields.filter((x) => x.id !== f.id) })} aria-label={`Remove ${f.label}`}>Remove</button>
          </li>
        ))}
      </ul>
      <p className="add-fields">
        <button type="button" className="link" onClick={() => add({ id: newId(), label: "New question", type: "text", required: false })}>Add a question</button>
        {!form.fields.some((f) => f.type === "email") && <button type="button" className="link" onClick={() => add({ id: newId(), label: "Email address", type: "email", required: true })}>Add email address</button>}
        {!form.fields.some((f) => f.purpose) && <button type="button" className="link" onClick={() => add({ ...CONSENT, id: newId() })}>Add email consent</button>}
      </p>
    </>
  );
}
