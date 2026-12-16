import Link from "next/link";
import { buttonClass } from "@/components/ui";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-md py-24 text-center">
      <p className="font-mono text-sm text-muted">404</p>
      <h1 className="mt-2 text-2xl font-semibold">Nothing here</h1>
      <p className="mt-2 text-sm text-muted">That call or page doesn&apos;t exist, or the demo data was reset.</p>
      <Link href="/" className={`${buttonClass.primary} mt-6`}>
        Back to the overview
      </Link>
    </div>
  );
}
