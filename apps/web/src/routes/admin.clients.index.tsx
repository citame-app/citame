import { permissionsFor } from "@sob/contracts";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { PageHeading } from "~/components/pages";
import { ClientTransfer } from "~/features/admin/clients/client-transfer";
import { ClientsView } from "~/features/admin/clients/clients-view";
import { NewClient } from "~/features/admin/clients/new-client";
import { validateClientsSearch } from "~/features/admin/clients/search";
import { adminHead } from "~/features/admin/route-head";
import { useI18n } from "~/i18n/react";

export const Route = createFileRoute("/admin/clients/")({
  validateSearch: validateClientsSearch,
  head: adminHead("clients.title"),
  component: ClientsPage,
});

function ClientsPage() {
  const { t } = useI18n();
  const search = Route.useSearch();
  const { session } = Route.useRouteContext();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <div className="view-clients">
      <PageHeading title={t("clients.title")} lead={t("clients.lead")} />
      {session && permissionsFor(session.user.role, session.accessPreset).editClients && (
        <div className="mb-4 flex justify-end">
          <NewClient
            invite={
              permissionsFor(session.user.role, session.accessPreset).editCatalog
                ? { consent: permissionsFor(session.user.role, session.accessPreset).deleteClients }
                : undefined
            }
            onCreated={(client) =>
              void navigate({ to: "/admin/clients/$id", params: { id: client.id } })
            }
          />
        </div>
      )}
      {session && permissionsFor(session.user.role, session.accessPreset).deleteClients && (
        <ClientTransfer search={search.q} />
      )}
      <ClientsView
        search={search}
        canImport={Boolean(
          session && permissionsFor(session.user.role, session.accessPreset).editClients,
        )}
        onSearchChange={(next) => void navigate({ search: next, replace: true })}
        onComposeCampaign={
          session && permissionsFor(session.user.role, session.accessPreset).editCatalog
            ? (campaign) => void navigate({ to: "/admin/marketing", search: { campaign } })
            : undefined
        }
        onOpenClient={(id) => void navigate({ to: "/admin/clients/$id", params: { id } })}
      />
    </div>
  );
}
