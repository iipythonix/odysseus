import { useEffect, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { get, post, put, del } from "@/lib/api";
import { Plus, Trash2, Download } from "lucide-react";

type Contact = { uid?: string; id?: string; name?: string; email?: string; emails?: string[]; phones?: string[] };

export default function Contacts() {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<Contact | null>(null);

  const load = () => get("/api/contacts/list").then((d) => setContacts(d.contacts || []));
  useEffect(() => { load(); }, []);

  async function search() {
    if (!q.trim()) return load();
    const d = await get(`/api/contacts/search?q=${encodeURIComponent(q)}`);
    setContacts(d.results || d.contacts || []);
  }
  async function remove(c: Contact) {
    const id = c.uid || c.id; if (!id) return;
    if (confirm(`Delete ${c.name}?`)) { await del(`/api/contacts/${id}`); load(); }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Contacts" subtitle="Local address book (CardDAV-syncable)."
        action={<div className="flex gap-2">
          <Button variant="outline" onClick={() => window.open("/api/contacts/export?format=vcf", "_blank")}><Download className="size-4 mr-1" /> Export</Button>
          <Button onClick={() => setEditing({ name: "", email: "" })}><Plus className="size-4 mr-1" /> Add</Button>
        </div>} />
      <div className="flex gap-2">
        <Input className="max-w-sm" placeholder="Search contacts…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && search()} />
        <Button variant="outline" onClick={search}>Search</Button>
      </div>
      <Card>
        <CardHeader><CardTitle className="text-sm">{contacts.length} contacts</CardTitle></CardHeader>
        <CardContent className="space-y-1">
          {contacts.length === 0 && <p className="text-sm text-muted-foreground">No contacts.</p>}
          {contacts.map((c, i) => (
            <div key={c.uid || c.id || i} className="flex items-center gap-3 border-b border-border/50 py-2 last:border-0 text-sm">
              <div className="flex-1 min-w-0">
                <button className="font-medium hover:text-primary" onClick={() => setEditing(c)}>{c.name || "(no name)"}</button>
                <div className="text-xs text-muted-foreground truncate">{c.email || (c.emails || []).join(", ")}</div>
              </div>
              <button className="p-1 text-muted-foreground hover:text-destructive" title="Delete" onClick={() => remove(c)}><Trash2 className="size-4" /></button>
            </div>
          ))}
        </CardContent>
      </Card>
      {editing && <ContactEditor contact={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </div>
  );
}

function ContactEditor({ contact, onClose, onSaved }: { contact: Contact; onClose: () => void; onSaved: () => void }) {
  const id = contact.uid || contact.id;
  const [name, setName] = useState(contact.name || "");
  const [email, setEmail] = useState(contact.email || (contact.emails || [])[0] || "");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      if (id) await put(`/api/contacts/${id}`, { name, emails: email ? [email] : [] });
      else await post("/api/contacts/add", { name, email });
      onSaved();
    } finally { setBusy(false); }
  }
  return (
    <Dialog open onClose={onClose} title={id ? "Edit contact" : "Add contact"}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy || !name.trim()}>{busy ? "Saving…" : "Save"}</Button></>}>
      <Input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
      <Input placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
    </Dialog>
  );
}
