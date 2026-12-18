import { useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { apiClient } from "@/services/apiClient";

type Ticket = { id: string; subject: string; status: string };
export default function PassengerSupport() {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const pending = useRef<string | null>(null);
  const tickets = useQuery({
    queryKey: ["support", user?.id],
    queryFn: async ({signal}) => (await apiClient.get<{ tickets: Ticket[] }>("/safety/me/tickets", {signal})).data.tickets,
    enabled: !!user, gcTime: 0, retry: 1,
  });

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const fields = new FormData(form);
    setBusy(true);
    setMessage("");
    try {
      pending.current ??= crypto.randomUUID();
      await apiClient.post("/safety/tickets", {
        category: fields.get("category"), subject: fields.get("subject"),
        message: fields.get("message"), idempotencyKey: pending.current
      });
      pending.current = null;
      form.reset();
      setMessage("Ticket saved. You can check its status below.");
      await tickets.refetch();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save ticket. Please retry.");
    } finally {
      setBusy(false);
    }
  }

  const field = "mt-1 block w-full rounded-lg border border-border bg-background p-3 text-sm";
  return <div className="mx-auto max-w-2xl space-y-5">
    <h1 className="text-2xl font-bold">Passenger support</h1>
    <p className="text-sm text-muted">This pilot saves tickets for review. It does not provide live assistance.
      Do not include passwords, pickup codes or contact details.</p>
    <Link className="block text-sm font-medium text-primary" to="/passenger/safety">Safety reports and emergency guidance →</Link>
    <form className="space-y-4 rounded-2xl border border-border bg-surface p-5" onSubmit={submit}
      onChange={() => { pending.current = null; setMessage(""); }}>
      <fieldset disabled={busy} className="space-y-4">
        <label className="block">Topic<select className={field} name="category">
          <option value="app_connectivity">App or connection issue</option>
          <option value="account_help">Account access</option>
          <option value="fare_question">Fare estimate</option>
          <option value="accessibility">Accessibility</option>
          <option value="other">Other</option>
        </select></label>
        <label className="block">Subject<input name="subject" className={field} minLength={4} maxLength={140} required /></label>
        <label className="block">Details<textarea className={field} name="message" rows={4} minLength={8} maxLength={1500} required /></label>
        <button className="rounded-xl bg-primary px-5 py-3 font-semibold text-white" type="submit">{busy ? "Saving…" : "Submit ticket"}</button>
      </fieldset>
      <p role="status" className="text-sm">{message}</p>
    </form>
    <h2 className="text-lg font-semibold">Your tickets</h2>
    {tickets.isLoading && <p>Loading tickets…</p>}
    {tickets.isError && <button onClick={() => void tickets.refetch()}>Could not load tickets. Retry</button>}
    {tickets.data?.length === 0 && <p className="text-sm text-muted">No tickets yet.</p>}
    {tickets.data?.map(t => <div key={t.id} className="flex justify-between gap-4 rounded-xl border border-border p-4">
      <span className="break-words">{t.subject}</span><strong>{t.status}</strong>
    </div>)}
  </div>;
}
