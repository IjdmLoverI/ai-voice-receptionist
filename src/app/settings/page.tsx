import type { Metadata } from "next";
import { ExportCard } from "@/components/settings/export-card";
import { SettingsForm } from "@/components/settings/settings-form";
import { Badge, Card, CardHeader, PageHeader } from "@/components/ui";
import { describeIntegrations } from "@/core/runtime";
import { settingsLock } from "@/server/access";
import { readDb } from "@/server/runtime";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const db = await readDb();
  const integrations = describeIntegrations(process.env);

  return (
    <>
      <PageHeader title="Settings" description="What the receptionist knows and how it sounds. Changes apply to the next call." />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <SettingsForm initial={db.settings} lockedReason={settingsLock(process.env)} canReset={process.env.DEMO_RESET === "true"} />
        <div className="space-y-6">
          <Card>
            <CardHeader title="Integrations" />
            <ul className="divide-y divide-line">
              {integrations.map((i) => (
                <li key={i.id} className="px-5 py-3.5">
                  <p className="flex items-center justify-between gap-2 text-sm font-semibold">
                    {i.label}
                    <Badge tone={i.mode === "live" ? "fern" : "amber"}>{i.mode === "live" ? "Live" : "Demo"}</Badge>
                  </p>
                  <p className="mt-0.5 text-xs text-muted">{i.detail}</p>
                </li>
              ))}
            </ul>
            <p className="border-t border-line px-5 py-3 text-xs text-muted">
              Real providers switch on with environment variables (see <code className="font-mono">.env.example</code>). Keys are never shown here.
            </p>
          </Card>
          <ExportCard />
        </div>
      </div>
    </>
  );
}
