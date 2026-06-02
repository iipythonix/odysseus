import { useEffect, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "@/components/Layout";
import Login from "@/pages/Login";
import Chat from "@/pages/Chat";
import Workspace from "@/pages/Workspace";
import Training from "@/pages/Training";
import Serving from "@/pages/Serving";
import Acp from "@/pages/Acp";
import Knowledge from "@/pages/Knowledge";
import McpImport from "@/pages/McpImport";
import Voice from "@/pages/Voice";
import Browser from "@/pages/Browser";
import Notes from "@/pages/Notes";
import Tasks from "@/pages/Tasks";
import Memory from "@/pages/Memory";
import Contacts from "@/pages/Contacts";
import Calendar from "@/pages/Calendar";
import Sessions from "@/pages/Sessions";
import Email from "@/pages/Email";
import Settings from "@/pages/Settings";
import Compare from "@/pages/Compare";
import Cookbook from "@/pages/Cookbook";
import Documents from "@/pages/Documents";
import Gallery from "@/pages/Gallery";
import Skills from "@/pages/Skills";
import Doctor from "@/pages/Doctor";
import { get } from "@/lib/api";

function RequireAuth({ children }: { children: JSX.Element }) {
  const [state, setState] = useState<"loading" | "ok" | "no">("loading");
  useEffect(() => {
    get("/api/auth/status")
      .then((s) => setState(s.authenticated ? "ok" : "no"))
      .catch(() => setState("no"));
  }, []);
  if (state === "loading")
    return <div className="min-h-screen grid place-items-center text-sm text-muted-foreground">Loading…</div>;
  if (state === "no") return <Navigate to="/login" replace />;
  return children;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        path="/*"
        element={
          <RequireAuth>
            <Layout>
              <Routes>
                <Route path="/" element={<Chat />} />
                <Route path="/chat" element={<Chat />} />
                <Route path="/workspace" element={<Workspace />} />
                <Route path="/training" element={<Training />} />
                <Route path="/serving" element={<Serving />} />
                <Route path="/acp" element={<Acp />} />
                <Route path="/knowledge" element={<Knowledge />} />
                <Route path="/mcp-import" element={<McpImport />} />
                <Route path="/voice" element={<Voice />} />
                <Route path="/browser" element={<Browser />} />
                <Route path="/notes" element={<Notes />} />
                <Route path="/tasks" element={<Tasks />} />
                <Route path="/memory" element={<Memory />} />
                <Route path="/contacts" element={<Contacts />} />
                <Route path="/calendar" element={<Calendar />} />
                <Route path="/sessions" element={<Sessions />} />
                <Route path="/email" element={<Email />} />
                <Route path="/settings" element={<Settings />} />
                <Route path="/compare" element={<Compare />} />
                <Route path="/cookbook" element={<Cookbook />} />
                <Route path="/documents" element={<Documents />} />
                <Route path="/gallery" element={<Gallery />} />
                <Route path="/skills" element={<Skills />} />
                <Route path="/doctor" element={<Doctor />} />
                <Route path="*" element={<Navigate to="/chat" replace />} />
              </Routes>
            </Layout>
          </RequireAuth>
        }
      />
    </Routes>
  );
}
