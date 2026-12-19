import { useState } from "react";
import { CHANNELS } from "../../shared/channels.ts";
import { assetName, charCount, checkAsset, fieldsFor } from "../../shared/checks.ts";
import type { Asset, CopyContent, FormContent, FormField, Issue, Plan } from "../../shared/types.ts";
import { api } from "./api.ts";
import { Icon } from "./Brand.tsx";
import type { CardProps } from "./Chat.tsx";
import { Preview } from "./Preview.tsx";

/** One draft at a time: look, then approve, edit or regenerate. */
export function ReviewCard({ plan, run, busy }: CardProps) {
  const [openId, setOpenId] = useState("");
  const [edit, setEdit] = useState<{ id: string; version: number; content: Asset["content"] } | null>(null);
  const asset = plan.assets.find((a) => a.id === openId) ?? plan.assets.find((a) => a.status === "draft") ?? plan.assets[0];
  const editing = edit?.id === asset.id && edit.version === asset.version ? edit : null;
  const content = editing?.content ?? asset.content;
  const issues = checkAsset({ ...asset, content });
  const locked = plan.status === "launched";
  const waiting = plan.assets.filter((a) => a.status === "draft");
  const ready = waiting.filter((a) => !checkAsset(a).length);
  const open = (id: string) => { setOpenId(id); setEdit(null); };
  const approve = async () => {
    const next = waiting.find((a) => a.id !== asset.id);
    if (await run(() => api("POST", `/assets/${asset.id}/approve`, { version: asset.version }), { doing: "Approving" }) && next) open(next.id);
  };
  const approveAll = () => run(async () => {
    let last: Plan = plan;
    for (const a of ready) last = await api<Plan>("POST", `/assets/${a.id}/approve`, { version: a.version });
    return last;
  }, { said: `Approve all ${ready.length}` });
  const save = async () => { if (editing && await run(() => api("PUT", `/assets/${asset.id}`, { version: asset.version, content: editing.content }), { doing: "Saving" })) { setOpenId(asset.id); setEdit(null); } };
  return (
    <div className="card review">
      <div className="chips" role="group" aria-label="Drafts">{plan.assets.map((a) => {
        const state = a.status === "approved" ? "Approved" : checkAsset(a).length ? "Needs a fix" : "To review";
        return <button key={a.id} className={`chip ${a.status === "approved" ? "done" : ""}`} aria-pressed={a.id === asset.id} onClick={() => open(a.id)}><span>{assetName(a)}<small>{state}</small></span>{a.status === "approved" && <Icon name="check" />}</button>;
      })}</div>
      <Preview asset={asset} content={content} plan={plan} />
      {issues.length > 0 && <div className="issues" role="status"><strong>Fix {issues.length === 1 ? "this" : `these ${issues.length}`} before approving</strong><ul>{issues.map((i, n) => <li key={n}>{i.message}</li>)}</ul></div>}
      {editing && <div className="plain">{asset.type === "form" ? <FormEditor form={content as FormContent} issues={issues} onChange={(c) => setEdit({ ...editing, content: c })} /> : <CopyEditor asset={asset} copy={content as CopyContent} issues={issues} onChange={(c) => setEdit({ ...editing, content: c })} />}</div>}
      {!locked && <div className="actions">{editing
        ? <><button className="button primary" disabled={busy} onClick={save}>Save changes</button><button className="button" onClick={() => setEdit(null)}>Cancel</button></>
        : <>{asset.status === "draft" && <button className="button primary" disabled={busy || issues.length > 0} onClick={approve}>Approve</button>}
          <button className="button" disabled={busy} onClick={() => { setOpenId(asset.id); setEdit({ id: asset.id, version: asset.version, content: asset.content }); }}>Edit</button>
          <button className="button" disabled={busy} onClick={() => { setOpenId(asset.id); run(() => api("POST", `/assets/${asset.id}/regenerate`, { version: asset.version }), { doing: "Rewriting" }); }}>Regenerate</button>
          {ready.length > 1 && <button className="link" disabled={busy} onClick={approveAll}>Approve all {ready.length}</button>}</>}</div>}
      <p className="hint">Written by {asset.generatedBy.startsWith("Templates") ? `t${asset.generatedBy.slice(1)}` : asset.generatedBy}.{asset.approvedBy ? ` Approved by ${asset.approvedBy}. Changing it removes the approval.` : ""}</p>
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
