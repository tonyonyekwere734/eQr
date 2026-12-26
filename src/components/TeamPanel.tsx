"use client";

import { useCallback, useEffect, useState } from "react";
import { PERMISSIONS, PERMISSION_LABELS } from "@/lib/permissions";

type Member = { id: string; name: string; email: string | null; role: string; status: string; isPrimary: boolean; isYou: boolean; departmentId: string | null };
type Dept = { id: string; name: string };
type Invite = { id: string; role: string; email: string | null; expiresAt: string };
const ROLE = { OWNER: "Owner", MANAGER: "Manager", GATE_STAFF: "Gate staff" } as Record<string, string>;

async function call(url: string, method: string, body?: unknown) {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

export default function TeamPanel({ isPrimary }: { isPrimary: boolean }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [departments, setDepartments] = useState<Dept[]>([]);
  const [msg, setMsg] = useState("");
  const [link, setLink] = useState("");
  const [role, setRole] = useState("MANAGER");

  const load = useCallback(async () => {
    const r = await call("/api/team", "GET");
    if (r.ok) { setMembers(r.data.members); setInvites(r.data.invitations); setDepartments(r.data.departments ?? []); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function act(url: string, method: string, body?: unknown) {
    const r = await call(url, method, body);
    setMsg(r.ok ? "" : r.data.error ?? "Something went wrong.");
    await load();
  }

  async function invite(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const grants = f.getAll("perm").map((permission) => ({ permission: String(permission) }));
    const r = await call("/api/team/invitations", "POST", {
      role, email: String(f.get("email") ?? "").trim() || null, grants: role === "OWNER" ? [] : grants, expiresInDays: Number(f.get("days")) || 7,
    });
    setMsg(r.ok ? "" : r.data.error ?? "Something went wrong.");
    setLink(r.ok ? r.data.link : "");
    if (r.ok) e.currentTarget.reset();
    await load();
  }

  return (
    <div className="stack">
      <p className="error" role="alert" aria-live="polite">{msg}</p>

      <section className="card stack">
        <h2 className="d">People</h2>
        {[...departments, { id: "", name: "No department" }].map((dept) => {
          const group = members.filter((m) => (m.departmentId ?? "") === dept.id);
          if (departments.length === 0 ? false : group.length === 0 && dept.id === "") return null;
          return (
            <div key={dept.id || "none"} className="stack">
              {departments.length > 0 && <h3 className="muted small">{dept.name} ({group.length})</h3>}
              {group.map((m) => (
                <div key={m.id} className="row">
                  <div>
                    <b>{m.name}{m.isYou ? " (you)" : ""}</b>
                    <div className="muted small">{m.email} · {m.isPrimary ? "Primary owner" : ROLE[m.role]}{m.status === "SUSPENDED" ? " · Suspended" : ""}</div>
                    {departments.length > 0 && (
                      <select aria-label={`Department for ${m.name}`} value={m.departmentId ?? ""}
                              onChange={(e) => void act(`/api/team/members/${m.id}/department`, "PUT", { departmentId: e.target.value || null })}>
                        <option value="">No department</option>
                        {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                      </select>
                    )}
                  </div>
                  {!m.isYou && !m.isPrimary && (
                    <div className="pair">
                      <button className="btn ghost sm-btn" onClick={() => void act(`/api/team/members/${m.id}`, "PATCH", { status: m.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE" })}>
                        {m.status === "ACTIVE" ? "Suspend" : "Reinstate"}
                      </button>
                      {isPrimary && m.role !== "OWNER" && (
                        <button className="btn ghost sm-btn" onClick={() => void act(`/api/team/members/${m.id}`, "PATCH", { role: "OWNER" })}>Make owner</button>
                      )}
                      {isPrimary && m.role === "OWNER" && (
                        <button className="btn ghost sm-btn" onClick={() => void act(`/api/team/members/${m.id}`, "PATCH", { role: "MANAGER" })}>Make manager</button>
                      )}
                      <button className="btn ghost sm-btn" onClick={() => { if (confirm(`Remove ${m.name}?`)) void act(`/api/team/members/${m.id}`, "DELETE"); }}>Remove</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          );
        })}
      </section>

      <section className="card stack">
        <h2 className="d">Departments</h2>
        <p className="muted small">Departments only group people. They never change what anyone is allowed to do.</p>
        {departments.map((d) => (
          <div key={d.id} className="row">
            <b>{d.name}</b>
            <div className="pair">
              <button className="btn ghost sm-btn" onClick={() => { const name = prompt("New name", d.name); if (name) void act(`/api/team/departments/${d.id}`, "PATCH", { name }); }}>Rename</button>
              <button className="btn ghost sm-btn" onClick={() => { if (confirm(`Delete ${d.name}? Its people stay on the team without a department.`)) void act(`/api/team/departments/${d.id}`, "DELETE"); }}>Delete</button>
            </div>
          </div>
        ))}
        <form className="pair" onSubmit={async (e) => { e.preventDefault(); const form = e.currentTarget; const name = String(new FormData(form).get("name") ?? ""); await act("/api/team/departments", "POST", { name }); form.reset(); }}>
          <input name="name" placeholder="New department, for example Gate team" maxLength={40} required />
          <button className="btn ghost sm-btn">Add</button>
        </form>
      </section>

      {invites.length > 0 && (
        <section className="card stack">
          <h2 className="d">Pending invitations</h2>
          {invites.map((i) => (
            <div key={i.id} className="row">
              <div><b>{ROLE[i.role]}</b><div className="muted small">{i.email ?? "Shareable link"} · expires {new Date(i.expiresAt).toLocaleDateString()}</div></div>
              <button className="btn ghost sm-btn" onClick={() => void act(`/api/team/invitations/${i.id}`, "DELETE")}>Revoke</button>
            </div>
          ))}
        </section>
      )}

      <form className="card stack" onSubmit={invite}>
        <h2 className="d">Invite someone</h2>
        <label className="field">Role
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            {isPrimary && <option value="OWNER">Owner</option>}
            <option value="MANAGER">Manager</option>
            <option value="GATE_STAFF">Gate staff</option>
          </select>
        </label>
        <label className="field">Email {role === "OWNER" ? "(required)" : "(optional: leave empty for a shareable link)"}
          <input name="email" type="email" required={role === "OWNER"} />
        </label>
        {role !== "OWNER" && (
          <fieldset className="stack">
            <legend className="muted small">Extra permissions, on top of the role</legend>
            {PERMISSIONS.map((p) => (
              <label key={p} className="small"><input type="checkbox" name="perm" value={p} /> {PERMISSION_LABELS[p]}</label>
            ))}
          </fieldset>
        )}
        <label className="field">Expires in (days)<input name="days" type="number" min={1} max={30} defaultValue={7} /></label>
        <button className="btn">Create invitation</button>
        {link && <p className="small">Share this link once: <br /><code style={{ wordBreak: "break-all" }}>{link}</code></p>}
      </form>
    </div>
  );
}
