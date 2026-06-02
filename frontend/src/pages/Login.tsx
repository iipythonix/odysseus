import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { get, post } from "@/lib/api";

export default function Login() {
  const nav = useNavigate();
  const [passwordless, setPasswordless] = useState(true);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    get("/api/auth/status")
      .then((s) => {
        if (s.authenticated) nav("/chat", { replace: true });
        setPasswordless(!!s.passwordless);
        const saved = localStorage.getItem("odysseus-last-user");
        if (saved) setUsername(saved);
      })
      .catch(() => {});
  }, [nav]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const body: any = { username };
      if (!passwordless) body.password = password;
      const r = await post("/api/auth/login", body);
      if (!r.ok) throw new Error("Login failed");
      localStorage.setItem("odysseus-last-user", username);
      nav("/workspace", { replace: true });
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl">Odysseus</CardTitle>
          <CardDescription>
            {passwordless ? "Enter a username to continue" : "Sign in to your workspace"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="username">Username</Label>
              <Input id="username" value={username} autoFocus onChange={(e) => setUsername(e.target.value)} required />
            </div>
            {!passwordless && (
              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
              </div>
            )}
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? "…" : passwordless ? "Continue" : "Sign in"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
