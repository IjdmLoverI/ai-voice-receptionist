import { Download } from "lucide-react";
import { Card, CardHeader, buttonClass } from "../ui";

export function ExportCard() {
  return (
    <Card>
      <CardHeader title="Export the assistant" />
      <div className="space-y-3 px-5 py-4 text-sm">
        <p className="text-muted">
          Already on a voice platform? Download this receptionist (prompt, greeting and tools) for Vapi or Retell. Its tools call this app, so bookings and texts still land
          here.
        </p>
        <div className="flex flex-wrap gap-2">
          <a href="/api/export/vapi" download className={buttonClass.secondary}>
            <Download className="size-4" aria-hidden="true" />
            Vapi JSON
          </a>
          <a href="/api/export/retell" download className={buttonClass.secondary}>
            <Download className="size-4" aria-hidden="true" />
            Retell JSON
          </a>
        </div>
        <p className="text-xs text-muted">
          The tool secret is a placeholder. Set <code className="font-mono">TOOLS_SECRET</code> on the app and paste it into the platform.
        </p>
      </div>
    </Card>
  );
}
