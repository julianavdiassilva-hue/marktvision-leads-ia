"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { ActionButton, ActionForm, Field, SubmitButton } from "@/components/forms";
import { Badge, Panel } from "@/components/ui";
import { changeUserCompanyRoleAction, linkUserCompanyAction, unlinkUserCompanyAction } from "@/app/actions/users";

type Row = { company_id: string; company_name: string; role: "company_admin" | "seller"; is_active: boolean; company_active: boolean };

/** Um login, várias empresas: a pessoa entra uma vez e troca de empresa no topo da tela. */
export function UserCompanies({ userId, rows, companies }: { userId: string; rows: Row[]; companies: { id: string; name: string }[] }) {
  const active = rows.filter((r) => r.is_active);
  const available = companies.filter((c) => !active.some((r) => r.company_id === c.id));
  return (
    <Panel title="Empresas deste acesso" padded={false}
      description="O mesmo login e senha entram em todas as empresas abaixo. A pessoa troca de empresa no topo da tela, sem sair do sistema; os dados de cada empresa continuam separados.">
      <ul data-testid="empresas-do-acesso" className="divide-y divide-line">
        {active.map((r) => (
          <li key={r.company_id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
            <div className="min-w-0">
              <p className="text-[15px] font-semibold">{r.company_name}</p>
              {!r.company_active && <Badge tone="red">Empresa desativada</Badge>}
            </div>
            <div className="flex items-center gap-3">
              <RoleSelect userId={userId} companyId={r.company_id} role={r.role} label={`Tipo de acesso em ${r.company_name}`} />
              {active.length > 1 && (
                <ActionButton variant="danger" action={() => unlinkUserCompanyAction(userId, r.company_id)}
                  confirm={`Retirar o acesso deste login à empresa ${r.company_name}? O histórico dele nessa empresa é mantido.`}>
                  Retirar acesso
                </ActionButton>
              )}
            </div>
          </li>
        ))}
        {active.length === 0 && <li className="px-5 py-4 text-[15px] text-muted">Nenhuma empresa ativa para este login.</li>}
      </ul>
      {available.length > 0 && (
        <div className="border-t border-line p-5">
          <ActionForm action={linkUserCompanyAction.bind(null, userId)}>
            <div className="grid gap-4 sm:grid-cols-[1fr_220px_auto] sm:items-end">
              <Field label="Adicionar empresa a este acesso" name="companyId">
                <select name="companyId" className="input" defaultValue="">
                  <option value="" disabled>Selecione a empresa</option>
                  {available.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
              <Field label="Tipo de acesso" name="role">
                <select name="role" className="input" defaultValue="company_admin">
                  <option value="company_admin">Administrador da empresa</option>
                  <option value="seller">Vendedor</option>
                </select>
              </Field>
              <SubmitButton pendingText="Adicionando...">Adicionar empresa</SubmitButton>
            </div>
          </ActionForm>
        </div>
      )}
    </Panel>
  );
}

function RoleSelect({ userId, companyId, role, label }: { userId: string; companyId: string; role: Row["role"]; label: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  return (
    <span className="inline-flex flex-col">
      <span className="flex items-center gap-2">
        <select aria-label={label} className="input py-1.5" defaultValue={role} disabled={pending}
          onChange={(e) => {
            const v = e.target.value;
            setError(null);
            start(async () => { const r = await changeUserCompanyRoleAction(userId, companyId, v); if (!r.ok) setError(r.error); else router.refresh(); });
          }}>
          <option value="company_admin">Administrador da empresa</option>
          <option value="seller">Vendedor</option>
        </select>
        {pending && <Loader2 className="h-4 w-4 animate-spin text-brand" />}
      </span>
      {error && <span role="alert" className="mt-1 text-[13px] font-medium text-danger">{error}</span>}
    </span>
  );
}
