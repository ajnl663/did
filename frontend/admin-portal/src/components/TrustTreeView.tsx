import { useState } from "react";
import { ChevronDown, ChevronRight, GitBranch, ShieldAlert, ShieldCheck } from "lucide-react";

export interface TreeOrg {
  id: string;
  name: string;
  org_type: string;
  tier: number | null;
  status: string;
}

export interface TreeAccreditation {
  id: string;
  parent_org_id: string;
  child_org_id: string;
  accreditation_tier: number;
  permitted_credential_types: string[];
  can_delegate: boolean;
  co_attestation_required: boolean;
  status: string;
}

interface TrustTreeNodeProps {
  org: TreeOrg;
  accreditation?: TreeAccreditation;
  ancestorBroken: boolean;
  orgsById: Map<string, TreeOrg>;
  accsByParent: Map<string, TreeAccreditation[]>;
  visited: Set<string>;
  onRevoke?: (accId: string) => void;
  onInspectChain?: (orgId: string) => void;
  ownOrgId?: string;
}

function TrustTreeNode({
  org,
  accreditation,
  ancestorBroken,
  orgsById,
  accsByParent,
  visited,
  onRevoke,
  onInspectChain,
  ownOrgId,
}: TrustTreeNodeProps) {
  const [expanded, setExpanded] = useState(true);

  const isRevoked = accreditation?.status === "revoked" || org.status === "revoked";
  const chainBroken = ancestorBroken || isRevoked;

  const rawChildren = accsByParent.get(org.id) ?? [];
  const nextVisited = new Set(visited);
  nextVisited.add(org.id);

  const childEntries = rawChildren
    .filter((acc) => !nextVisited.has(acc.child_org_id))
    .map((acc) => ({
      acc,
      childOrg: orgsById.get(acc.child_org_id),
    }))
    .filter((entry): entry is { acc: TreeAccreditation; childOrg: TreeOrg } =>
      Boolean(entry.childOrg)
    );

  const hasChildren = childEntries.length > 0;
  const isRoot = org.tier === 0;

  return (
    <div className="relative">
      <div
        className={`rounded-xl border p-3.5 transition ${
          chainBroken
            ? "border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30"
            : isRoot
            ? "border-blue-300 dark:border-blue-800 bg-blue-50/60 dark:bg-blue-950/30"
            : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {hasChildren ? (
              <button
                type="button"
                onClick={() => setExpanded((e) => !e)}
                className="p-1 rounded-md text-slate-500 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800"
                title={expanded ? "Collapse branch" : "Expand branch"}
              >
                {expanded ? (
                  <ChevronDown className="h-4 w-4" />
                ) : (
                  <ChevronRight className="h-4 w-4" />
                )}
              </button>
            ) : (
              <span className="w-6 flex justify-center text-slate-300 dark:text-zinc-600">
                •
              </span>
            )}

            {chainBroken ? (
              <ShieldAlert className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" />
            ) : (
              <ShieldCheck className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
            )}

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-sm text-slate-900 dark:text-zinc-50 truncate">
                  {org.name}
                </span>
                <span className="rounded-md bg-slate-100 dark:bg-zinc-800 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                  {isRoot ? "Tier 0 • Root" : `Tier ${org.tier ?? "-"}`}
                </span>
                <span className="text-xs text-slate-500 dark:text-zinc-400">
                  {org.org_type}
                </span>
                {accreditation && (
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                      chainBroken
                        ? "bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800"
                        : "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800"
                    }`}
                  >
                    {isRevoked
                      ? "revoked"
                      : ancestorBroken
                      ? "chain broken"
                      : accreditation.status}
                  </span>
                )}
                {accreditation?.co_attestation_required && (
                  <span className="rounded-full bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                    Co-Attest Required
                  </span>
                )}
              </div>

              {accreditation && (
                <div className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                  Permitted:{" "}
                  <span className="text-slate-700 dark:text-zinc-300 font-medium">
                    {accreditation.permitted_credential_types.join(", ")}
                  </span>
                  {accreditation.can_delegate && " • Can Delegate"}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onInspectChain && !isRoot && (
              <button
                type="button"
                onClick={() => onInspectChain(org.id)}
                className="rounded-md border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-slate-50 dark:hover:bg-zinc-800 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-zinc-300"
              >
                Verify Chain
              </button>
            )}
            {onRevoke &&
              accreditation &&
              accreditation.status === "active" &&
              (!ownOrgId || accreditation.parent_org_id === ownOrgId) && (
                <button
                  type="button"
                  onClick={() => onRevoke(accreditation.id)}
                  className="rounded-md bg-rose-600 hover:bg-rose-700 px-2.5 py-1 text-xs font-semibold text-white"
                >
                  Revoke
                </button>
              )}
          </div>
        </div>
      </div>

      {hasChildren && expanded && (
        <div className="ml-5 sm:ml-8 pl-4 sm:pl-6 mt-2.5 space-y-2.5 border-l-2 border-slate-200 dark:border-zinc-800">
          {childEntries.map(({ acc, childOrg }) => (
            <TrustTreeNode
              key={acc.id}
              org={childOrg}
              accreditation={acc}
              ancestorBroken={chainBroken}
              orgsById={orgsById}
              accsByParent={accsByParent}
              visited={nextVisited}
              onRevoke={onRevoke}
              onInspectChain={onInspectChain}
              ownOrgId={ownOrgId}
            />
          ))}
        </div>
      )}
    </div>
  );
}

interface TrustTreeViewProps {
  title?: string;
  rootOrgId?: string;
  organisations: TreeOrg[];
  accreditations: TreeAccreditation[];
  onRevoke?: (accId: string) => void;
  onInspectChain?: (orgId: string) => void;
  ownOrgId?: string;
}

export function TrustTreeView({
  title = "Tiered Trust Hierarchy",
  rootOrgId,
  organisations,
  accreditations,
  onRevoke,
  onInspectChain,
  ownOrgId,
}: TrustTreeViewProps) {
  const orgsById = new Map(organisations.map((o) => [o.id, o]));
  const accsByParent = new Map<string, TreeAccreditation[]>();

  for (const acc of accreditations) {
    const list = accsByParent.get(acc.parent_org_id) ?? [];
    list.push(acc);
    accsByParent.set(acc.parent_org_id, list);
  }

  const startOrg = rootOrgId
    ? orgsById.get(rootOrgId)
    : organisations.find((o) => o.tier === 0);

  return (
    <div className="bg-white dark:bg-zinc-900 rounded-xl border border-slate-200 dark:border-zinc-800 p-6 shadow-sm">
      <div className="flex items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2">
          <GitBranch className="h-5 w-5 text-blue-600 dark:text-blue-400" />
          <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-50">
            {title}
          </h3>
        </div>
        <span className="text-xs text-slate-500 dark:text-zinc-400">
          {organisations.length} orgs • {accreditations.length} links
        </span>
      </div>

      {startOrg ? (
        <TrustTreeNode
          org={startOrg}
          ancestorBroken={false}
          orgsById={orgsById}
          accsByParent={accsByParent}
          visited={new Set()}
          onRevoke={onRevoke}
          onInspectChain={onInspectChain}
          ownOrgId={ownOrgId}
        />
      ) : (
        <p className="text-sm text-slate-500 dark:text-zinc-400">
          No root or starting organisation found yet to build the hierarchy tree.
        </p>
      )}
    </div>
  );
}
