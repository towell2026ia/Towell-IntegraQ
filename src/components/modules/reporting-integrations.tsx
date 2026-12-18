"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { reportingModules, type ReportingScope } from "@/lib/reporting-catalog";

type Item = { id: string; name: string };
type Integration = Item & {
  description: string;
  revision: number;
  scope: ReportingScope;
  state: string;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
};
type Catalog = {
  organization: Item;
  processes: Item[];
  departments: Item[];
  clients: Integration[];
  companies: (Item & { code: string })[];
  sites: (Item & { company: string })[];
};
type Activity = {
  at: string;
  endpoint: string;
  status: number;
  delivered: number;
  elapsed_ms: number;
  result: string;
};
type Action = { op: "create" } | { op: "rotate" | "revoke" | "history"; client: Integration };

async function request(op = "list", config: object = {}) {
  const res = await fetch("/api/admin/integrations", {
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
    ...(op === "list"
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ op, config }),
        }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "No se pudo confirmar la operación.");
  return data;
}
function date(value: string | null) {
  return value ? new Date(value).toLocaleString("es-MX") : "Sin uso";
}
function selector(name: string, label: string, items: Item[], required = false) {
  return (
    <label>
      <span>{label}</span>
      <select
        name={name}
        multiple
        size={Math.min(7, Math.max(items.length, 2))}
        required={required}
        style={{ height: "auto" }}
      >
        {items.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function AccessScope({ catalog }: { catalog: Catalog }) {
  const [companies, setCompanies] = useState<string[]>([]);
  const [processes, setProcesses] = useState(false);
  const [departments, setDepartments] = useState(false);
  const sites = catalog.sites.filter((s) => companies.includes(s.company));
  return (
    <>
      <div className="user-account-form-grid">
        <label>
          <span>Nombre de la integración</span>
          <input required name="name" maxLength={100} />
        </label>
        <label>
          <span>Descripción</span>
          <input name="description" maxLength={500} />
        </label>
        <label>
          <span>Organización autorizada</span>
          <select name="organization" required>
            <option value={catalog.organization.id}>{catalog.organization.name}</option>
          </select>
        </label>
      </div>
      <p>Selecciona los módulos y el alcance de lectura. Usa Ctrl o Cmd para seleccionar varias opciones.</p>
      <div className="user-account-form-grid">
        {selector(
          "modules",
          "Módulos",
          Object.entries(reportingModules).map(([id, name]) => ({ id, name })),
          true,
        )}
        <div>
          <label className="authorizer-toggle">
            <input
              type="checkbox"
              name="allProcesses"
              checked={processes}
              onChange={(e) => setProcesses(e.target.checked)}
            />
            Todos los procesos, incluidos registros sin proceso
          </label>
          {!processes && selector("processes", "Procesos", catalog.processes, true)}
        </div>
        <div>
          <label className="authorizer-toggle">
            <input
              type="checkbox"
              name="allDepartments"
              checked={departments}
              onChange={(e) => setDepartments(e.target.checked)}
            />
            Todos los departamentos, incluidos registros sin departamento
          </label>
          {!departments && selector("departments", "Departamentos", catalog.departments, true)}
        </div>
      </div>
      <label className="authorizer-toggle">
        <input type="checkbox" name="internal" />
        Registros internos sin empresa externa
      </label>
      <div className="user-account-form-grid">
        <label>
          <span>Clientes y proveedores</span>
          <select
            name="companies"
            multiple
            size={6}
            style={{ height: "auto" }}
            value={companies}
            onChange={(e) => setCompanies(Array.from(e.target.selectedOptions, (o) => o.value))}
          >
            {catalog.companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {c.code}
              </option>
            ))}
          </select>
        </label>
        {sites.length > 0 &&
          selector(
            "sites",
            "Sucursales autorizadas",
            sites.map((s) => ({
              ...s,
              name: catalog.companies.find((c) => c.id === s.company)?.name + " · " + s.name,
            })),
          )}
      </div>
      {companies.length > 0 && (
        <label className="authorizer-toggle">
          <input type="checkbox" name="companyWide" />
          Incluir registros sin sucursal de las empresas seleccionadas
        </label>
      )}
    </>
  );
}

export function ReportingIntegrations({ query }: { query: string }) {
  const [catalog, setCatalog] = useState<Catalog>();
  const [action, setAction] = useState<Action>();
  const [history, setHistory] = useState<Activity[]>([]);
  const [secret, setSecret] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    let current = true;
    request()
      .then((data) => {
        if (current) setCatalog(data);
      })
      .catch(() => {
        if (current) setNotice("No se pudieron consultar las integraciones.");
      });
    return () => {
      current = false;
    };
  }, []);

  async function run(op: string, config: object) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setNotice("");
    try {
      const data = await request(op, config);
      if (op === "history") setHistory(data);
      else {
        setAction(undefined);
        if (data.key) setSecret(data.key);
        if (op === "revoke") setNotice("Clave revocada.");
        if (op === "list") setCatalog(data);
        else setCatalog(await request());
      }
    } catch (e) {
      setNotice(
        e instanceof Error && e.name === "Error"
          ? e.message
          : "No se pudo confirmar la operación. Actualiza antes de reintentar.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!action || action.op === "history") return;
    const values = new FormData(e.currentTarget);
    const expiresAt =
      action.op === "revoke" ? undefined : new Date(String(values.get("expiry"))).toISOString();
    if (action.op !== "create") {
      void run(action.op, { id: action.client.id, revision: action.client.revision, expiresAt });
      return;
    }
    const scope = {
      modules: values.getAll("modules"),
      companies: values.getAll("companies"),
      sites: values.getAll("sites"),
      processes: values.getAll("processes"),
      departments: values.getAll("departments"),
      internal: values.has("internal"),
      allProcesses: values.has("allProcesses"),
      allDepartments: values.has("allDepartments"),
      companyWide: values.has("companyWide"),
    };
    if (!scope.internal && !scope.companies.length) {
      setNotice("Selecciona registros internos o una empresa.");
      return;
    }
    void run("create", {
      name: values.get("name"),
      description: values.get("description"),
      organization: values.get("organization"),
      expiresAt,
      scope,
    });
  }

  const clients = catalog?.clients.filter((c) =>
    [c.name, c.description, c.state]
      .join(" ")
      .toLocaleLowerCase("es-MX")
      .includes(query.trim().toLocaleLowerCase("es-MX")),
  );
  return (
    <section className="user-inheritance-preview">
      <div className="section-title-row" style={{ flexWrap: "wrap" }}>
        <h3>Integraciones y API</h3>
        {!secret && !action && (
          <div className="module-heading-actions">
            <button
              type="button"
              className="button button-secondary"
              disabled={busy}
              onClick={() => void run("list", {})}
            >
              Actualizar
            </button>
            <button
              type="button"
              className="button button-primary"
              disabled={!catalog || busy}
              onClick={() => {
                setNotice("");
                setAction({ op: "create" });
              }}
            >
              Crear integración
            </button>
          </div>
        )}
      </div>
      {notice && <p role="status">{notice}</p>}
      {busy && <p role="status">Procesando…</p>}
      {secret ? (
        <>
          <p>Esta clave se muestra una sola vez. Guárdala en el gestor de secretos del backend autorizado.</p>
          <div className="user-account-form-grid">
            <label>
              <span>Clave API</span>
              <input readOnly autoComplete="off" value={secret} onFocus={(e) => e.target.select()} />
            </label>
          </div>
          <div className="module-heading-actions">
            <button
              type="button"
              className="button button-primary"
              onClick={() =>
                navigator.clipboard
                  .writeText(secret)
                  .then(() => setNotice("Clave copiada."))
                  .catch(() => setNotice("Selecciona y copia la clave manualmente."))
              }
            >
              Copiar clave
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => {
                setSecret("");
                setNotice("");
              }}
            >
              Cerrar
            </button>
          </div>
        </>
      ) : action && catalog ? (
        <form onSubmit={submit}>
          {action.op === "create" ? (
            <AccessScope catalog={catalog} />
          ) : (
            <>
              <h4>{action.client.name}</h4>
              <p>{action.client.scope.modules.map((m) => reportingModules[m]).join(" · ")}</p>
              <p>
                Procesos ·{" "}
                {action.client.scope.allProcesses ? "Todos" : action.client.scope.processes.join(", ")}.
                Departamentos ·{" "}
                {action.client.scope.allDepartments
                  ? "Todos"
                  : catalog.departments
                      .filter((x) => action.client.scope.departments.includes(x.id))
                      .map((x) => x.name)
                      .join(", ")}
              </p>
              <p>
                {action.client.scope.internal ? "Incluye registros internos. " : ""}
                {catalog.companies
                  .filter((x) => action.client.scope.companies.includes(x.id))
                  .map((x) => x.name)
                  .join(", ")}
                {action.client.scope.companyWide ? " · Incluye registros sin sucursal. " : " "}
                {catalog.sites
                  .filter((x) => action.client.scope.sites.includes(x.id))
                  .map((x) => x.name)
                  .join(", ")}
              </p>
            </>
          )}
          {action.op === "history" ? (
            <div className="access-table-wrap">
              <table className="access-table">
                <thead>
                  <tr>
                    {["Fecha", "Operación", "Estado", "Resultado", "Registros", "ms"].map((x) => (
                      <th key={x}>{x}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {history.map((h, i) => (
                    <tr key={i}>
                      <td>{date(h.at)}</td>
                      <td>{h.endpoint}</td>
                      <td>{h.status}</td>
                      <td>{h.result}</td>
                      <td>{h.delivered}</td>
                      <td>{h.elapsed_ms}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <>
              {action.op !== "create" && (
                <p>Al confirmar, la clave anterior dejará de funcionar inmediatamente.</p>
              )}
              {action.op !== "revoke" && (
                <div className="user-account-form-grid">
                  <label>
                    <span>Vencimiento en hora local</span>
                    <input type="datetime-local" name="expiry" required />
                  </label>
                </div>
              )}
              <button className="button button-primary" disabled={busy} type="submit">
                {action.op === "create"
                  ? "Generar clave"
                  : action.op === "rotate"
                    ? "Confirmar renovación"
                    : "Confirmar revocación"}
              </button>
            </>
          )}
          <button
            className="button button-secondary"
            disabled={busy}
            type="button"
            onClick={() => {
              setAction(undefined);
              setNotice("");
            }}
          >
            {action.op === "history" ? "Volver" : "Cancelar"}
          </button>
        </form>
      ) : (
        catalog && (
          <div className="access-table-wrap">
            <table className="access-table">
              <thead>
                <tr>
                  {["Integración", "Estado", "Creación", "Vencimiento", "Último uso", "Acciones"].map((x) => (
                    <th key={x}>{x}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {clients?.map((client) => (
                  <tr key={client.id}>
                    <td>
                      <strong>{client.name}</strong>
                      <small className="access-cell-detail">{client.description}</small>
                    </td>
                    <td>{client.state}</td>
                    <td>{date(client.createdAt)}</td>
                    <td>{date(client.expiresAt)}</td>
                    <td>{date(client.lastUsedAt)}</td>
                    <td>
                      <div className="module-heading-actions">
                        {(["history", "rotate", "revoke"] as const).map(
                          (op) =>
                            (op === "history" || client.state !== "Revocada") && (
                              <button
                                className="button button-secondary"
                                disabled={busy}
                                type="button"
                                key={op}
                                onClick={() => {
                                  setNotice("");
                                  setAction({ op, client });
                                  if (op === "history") {
                                    setHistory([]);
                                    void run(op, { id: client.id });
                                  }
                                }}
                              >
                                {op === "history" ? "Actividad" : op === "rotate" ? "Renovar" : "Revocar"}
                              </button>
                            ),
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </section>
  );
}
