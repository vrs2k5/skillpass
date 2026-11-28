
import { useState, type FormEvent, type ReactNode } from "react";
import axios from "axios";
import "./App.css";

const API = import.meta.env.VITE_API_URL || "http://localhost:3000";

type User = {
  id: string;
  name: string;
  email: string;
  role: string;
};

type Verification = {
  status: string;
  genuine: boolean;
  certificateNumber?: string;
  candidateName?: string;
  course?: string;
  courseCode?: string;
  issuedAt?: string;
  replacementCertificateNumber?: string | null;
  message: string;
};

const api = axios.create({ baseURL: API });

function getError(error: unknown) {
  if (axios.isAxiosError(error)) {
    return error.response?.data?.message || error.message;
  }
  return "Something went wrong. Please try again.";
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="panel">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  required = true,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
  required?: boolean;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        required={required}
      />
    </label>
  );
}

function App() {
  const [token, setToken] = useState(
    () => localStorage.getItem("skillpass_token") || ""
  );

  const [user, setUser] = useState<User | null>(() => {
    const saved = localStorage.getItem("skillpass_user");
    return saved ? (JSON.parse(saved) as User) : null;
  });

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loginError, setLoginError] = useState("");
  const [busy, setBusy] = useState(false);

  const [certificateNumber, setCertificateNumber] = useState("");
  const [verification, setVerification] = useState<Verification | null>(null);

  const [courseId, setCourseId] = useState("");
  const [csvFile, setCsvFile] = useState<File | null>(null);

  const [batchId, setBatchId] = useState("");
  const [decision, setDecision] = useState("APPROVED");
  const [remarks, setRemarks] = useState("");

  const [cancelNumber, setCancelNumber] = useState("");
  const [cancelReason, setCancelReason] = useState("");

  const [correctionNumber, setCorrectionNumber] = useState("");
  const [proposedName, setProposedName] = useState("");
  const [correctionReason, setCorrectionReason] = useState("");

  const [correctionId, setCorrectionId] = useState("");
  const [correctionDecision, setCorrectionDecision] = useState("APPROVED");
  const [correctionRemarks, setCorrectionRemarks] = useState("");

  const role = user?.role || "";

  function clearMessages() {
    setNotice("");
    setError("");
    setLoginError("");
  }

  async function runAction(action: () => Promise<void>) {
    clearMessages();
    setBusy(true);

    try {
      await action();
    } catch (err) {
      setError(getError(err));
    } finally {
      setBusy(false);
    }
  }

  async function login(event: FormEvent) {
    event.preventDefault();

    clearMessages();
    setBusy(true);

    try {
      const response = await api.post("/api/auth/login", {
        email,
        password,
      });

      const nextToken = response.data.token as string;
      const nextUser = response.data.user as User;

      localStorage.setItem("skillpass_token", nextToken);
      localStorage.setItem("skillpass_user", JSON.stringify(nextUser));

      setToken(nextToken);
      setUser(nextUser);
      setPassword("");
      setLoginError("");
      setNotice("Welcome to SkillPass.");
    } catch (err) {
      setLoginError(getError(err));
    } finally {
      setBusy(false);
    }
  }

  function logout() {
    localStorage.removeItem("skillpass_token");
    localStorage.removeItem("skillpass_user");

    setToken("");
    setUser(null);
    setNotice("You have signed out.");
    setError("");
    setLoginError("");
  }

  async function verifyCertificate(event: FormEvent) {
    event.preventDefault();

    await runAction(async () => {
      const response = await api.get(
        `/api/verify/${encodeURIComponent(certificateNumber.trim())}`
      );

      setVerification(response.data as Verification);
    });
  }

  async function uploadBatch(event: FormEvent) {
    event.preventDefault();

    if (!csvFile) {
      setError("Please select a CSV file.");
      return;
    }

    await runAction(async () => {
      const form = new FormData();
      form.append("file", csvFile);
      form.append("courseId", courseId.trim());

      const response = await api.post("/api/batches/upload", form, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      setNotice(
        `Batch uploaded successfully. Batch ID: ${response.data.batchId}. ` +
          `Candidates: ${response.data.candidateCount}. Rule version: ${response.data.ruleVersion}.`
      );

      setCsvFile(null);
      setCourseId("");

      const input = document.getElementById("csv-file") as HTMLInputElement;
      if (input) input.value = "";
    });
  }

  async function districtDecision(event: FormEvent) {
    event.preventDefault();

    await runAction(async () => {
      const response = await api.post(
        `/api/approvals/${encodeURIComponent(batchId)}/district-decision`,
        { decision, remarks },
        { headers: { Authorization: `Bearer ${token}` } }
      );

      setNotice(
        `${response.data.message} Approval count: ${response.data.approvalCount}. ` +
          `Required: ${response.data.requiredApprovals}. Status: ${response.data.batchStatus}.`
      );

      setRemarks("");
    });
  }

  async function stateDecision(event: FormEvent) {
    event.preventDefault();

    await runAction(async () => {
      const response = await api.post(
        `/api/state/${encodeURIComponent(batchId)}/decision`,
        { decision, remarks },
        { headers: { Authorization: `Bearer ${token}` } }
      );

      setNotice(
        `${response.data.message} Status: ${response.data.batchStatus}. ` +
          `Certificates issued: ${response.data.certificatesIssued}.`
      );

      setRemarks("");
    });
  }

  async function cancelCertificate(event: FormEvent) {
    event.preventDefault();

    await runAction(async () => {
      const response = await api.post(
        `/api/certificates/${encodeURIComponent(cancelNumber)}/cancel`,
        { reason: cancelReason },
        { headers: { Authorization: `Bearer ${token}` } }
      );

      setNotice(
        response.data.message || "Certificate cancellation processed."
      );

      setCancelNumber("");
      setCancelReason("");
    });
  }

  async function submitCorrection(event: FormEvent) {
    event.preventDefault();

    await runAction(async () => {
      const response = await api.post(
        "/api/candidates/corrections",
        {
          certificateNumber: correctionNumber,
          proposedName,
          reason: correctionReason,
        },
        { headers: { Authorization: `Bearer ${token}` } }
      );

      setNotice(
        `${response.data.message} Request ID: ${response.data.correctionRequestId}`
      );

      setCorrectionNumber("");
      setProposedName("");
      setCorrectionReason("");
    });
  }

  async function reviewCorrection(event: FormEvent) {
    event.preventDefault();

    await runAction(async () => {
      const response = await api.post(
        `/api/state/corrections/${encodeURIComponent(correctionId)}/decision`,
        {
          decision: correctionDecision,
          remarks: correctionRemarks,
        },
        { headers: { Authorization: `Bearer ${token}` } }
      );

      setNotice(
        `${response.data.message} ` +
          (response.data.newCertificateNumber
            ? `New certificate: ${response.data.newCertificateNumber}`
            : "")
      );

      setCorrectionId("");
      setCorrectionRemarks("");
    });
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="/">
          <span className="brand-mark">S</span>
          <span>SkillPass</span>
        </a>

        <div className="topbar-right">
          <span className="system-status">
            <span className="status-dot" /> Certificate platform
          </span>

          {user && (
            <>
              <span className="user-name">{user.name}</span>
              <button
                className="button button-outline button-small"
                onClick={logout}
              >
                Sign out
              </button>
            </>
          )}
        </div>
      </header>

      <main className="main-content">
        <section className="welcome">
          <div>
            <p className="eyebrow">NAVODAYA SKILLS MISSION</p>
            <h1>Certificate management, made accountable.</h1>
            <p className="welcome-text">
              Manage training batches, review approvals and verify credentials
              through one secure platform.
            </p>
          </div>

          <div className="welcome-icon">SP</div>
        </section>

        {notice && (
          <div className="alert alert-success" role="status">
            <strong>Success</strong>
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice("")}>
              ×
            </button>
          </div>
        )}

        {error && (
          <div className="alert alert-error" role="alert">
            <strong>Action failed</strong>
            <span>{error}</span>
            <button type="button" onClick={() => setError("")}>
              ×
            </button>
          </div>
        )}

        <div className="content-grid">
          <div className="main-column">
            <Panel title="Public certificate verification">
              <p className="muted">
                Verify a certificate without signing in. Cancelled and replaced
                certificates are never shown as genuine.
              </p>

              <form onSubmit={verifyCertificate}>
                <Field
                  label="Certificate number"
                  value={certificateNumber}
                  onChange={setCertificateNumber}
                  placeholder="SP-2026-ABCDEF1234567890"
                />

                <button className="button button-primary" disabled={busy}>
                  {busy ? "Checking..." : "Verify certificate"}
                </button>
              </form>

              {verification && (
                <div
                  className={`verification-result ${
                    verification.genuine ? "valid" : "invalid"
                  }`}
                >
                  <div className="result-heading">
                    <span className="result-symbol">
                      {verification.genuine ? "✓" : "!"}
                    </span>

                    <div>
                      <strong>
                        {verification.genuine
                          ? "GENUINE CERTIFICATE"
                          : verification.status}
                      </strong>
                      <p>{verification.message}</p>
                    </div>
                  </div>

                  {verification.candidateName && (
                    <dl className="details">
                      <div>
                        <dt>Candidate</dt>
                        <dd>{verification.candidateName}</dd>
                      </div>

                      <div>
                        <dt>Course</dt>
                        <dd>
                          {verification.course} ({verification.courseCode})
                        </dd>
                      </div>

                      <div>
                        <dt>Certificate</dt>
                        <dd>{verification.certificateNumber}</dd>
                      </div>

                      <div>
                        <dt>Issued</dt>
                        <dd>
                          {verification.issuedAt
                            ? new Date(
                                verification.issuedAt
                              ).toLocaleDateString()
                            : "—"}
                        </dd>
                      </div>

                      {verification.replacementCertificateNumber && (
                        <div>
                          <dt>Replacement</dt>
                          <dd>
                            {verification.replacementCertificateNumber}
                          </dd>
                        </div>
                      )}
                    </dl>
                  )}
                </div>
              )}
            </Panel>

            {!user && (
              <Panel title="Staff and candidate sign in">
                <p className="muted">
                  Sign in with your assigned SkillPass account to access your
                  role-specific workspace.
                </p>

                <form onSubmit={login}>
                  <Field
                    label="Email address"
                    value={email}
                    onChange={(value) => {
                      setEmail(value);
                      setLoginError("");
                    }}
                    type="email"
                    placeholder="name@example.com"
                  />

                  <Field
                    label="Password"
                    value={password}
                    onChange={(value) => {
                      setPassword(value);
                      setLoginError("");
                    }}
                    type="password"
                    placeholder="Enter your password"
                  />

                  <button
                    className="button button-primary"
                    disabled={busy}
                  >
                    {busy ? "Signing in..." : "Sign in"}
                  </button>

                  {loginError && (
                    <div
                      className="alert alert-error login-error"
                      role="alert"
                      aria-live="assertive"
                    >
                      <strong>Sign-in failed</strong>
                      <span>{loginError}</span>
                      <button
                        type="button"
                        onClick={() => setLoginError("")}
                        aria-label="Dismiss sign-in error"
                      >
                        ×
                      </button>
                    </div>
                  )}
                </form>
              </Panel>
            )}

            {user && role === "CENTRE_ADMIN" && (
              <Panel title="Submit a training batch">
                <p className="muted">
                  Upload a CSV file. Every row is validated before any records
                  are saved. Maximum 5 MB and 5,000 candidates.
                </p>

                <form onSubmit={uploadBatch}>
                  <Field
                    label="Course ID"
                    value={courseId}
                    onChange={setCourseId}
                    placeholder="Enter the course UUID"
                  />

                  <label className="field">
                    <span>Candidate CSV file</span>
                    <input
                      id="csv-file"
                      type="file"
                      accept=".csv,text/csv"
                      onChange={(event) =>
                        setCsvFile(event.target.files?.[0] || null)
                      }
                      required
                    />
                  </label>

                  <p className="hint">
                    Required headers: candidateCode, fullName, email, phone,
                    marks, attendancePercent.
                  </p>

                  <button className="button button-primary" disabled={busy}>
                    Upload batch
                  </button>
                </form>
              </Panel>
            )}

            {user && role === "DISTRICT_OFFICER" && (
              <Panel title="District batch decision">
                <p className="muted">
                  Review a batch assigned to your district. Two distinct
                  district officers must approve it before it advances.
                </p>

                <form onSubmit={districtDecision}>
                  <Field
                    label="Batch ID"
                    value={batchId}
                    onChange={setBatchId}
                    placeholder="Enter batch UUID"
                  />

                  <label className="field">
                    <span>Decision</span>
                    <select
                      value={decision}
                      onChange={(event) => setDecision(event.target.value)}
                    >
                      <option value="APPROVED">Approve</option>
                      <option value="REJECTED">Reject</option>
                    </select>
                  </label>

                  <Field
                    label="Remarks (required for rejection)"
                    value={remarks}
                    onChange={setRemarks}
                    placeholder="Review remarks"
                    required={decision === "REJECTED"}
                  />

                  <button className="button button-primary" disabled={busy}>
                    Submit district decision
                  </button>
                </form>
              </Panel>
            )}

            {user && role === "STATE_ADMIN" && (
              <>
                <Panel title="Final batch decision">
                  <p className="muted">
                    Approve eligible batches or reject them with recorded
                    remarks. Approval triggers certificate issuance.
                  </p>

                  <form onSubmit={stateDecision}>
                    <Field
                      label="Batch ID"
                      value={batchId}
                      onChange={setBatchId}
                      placeholder="Enter batch UUID"
                    />

                    <label className="field">
                      <span>Decision</span>
                      <select
                        value={decision}
                        onChange={(event) => setDecision(event.target.value)}
                      >
                        <option value="APPROVED">Approve</option>
                        <option value="REJECTED">Reject</option>
                      </select>
                    </label>

                    <Field
                      label="Remarks (required for rejection)"
                      value={remarks}
                      onChange={setRemarks}
                      placeholder="Decision remarks"
                      required={decision === "REJECTED"}
                    />

                    <button className="button button-primary" disabled={busy}>
                      Submit state decision
                    </button>
                  </form>
                </Panel>

                <Panel title="Cancel a certificate">
                  <form onSubmit={cancelCertificate}>
                    <Field
                      label="Certificate number"
                      value={cancelNumber}
                      onChange={setCancelNumber}
                      placeholder="SP-2026-..."
                    />

                    <Field
                      label="Cancellation reason"
                      value={cancelReason}
                      onChange={setCancelReason}
                      placeholder="Explain why this certificate is cancelled"
                    />

                    <button className="button button-danger" disabled={busy}>
                      Cancel certificate
                    </button>
                  </form>
                </Panel>

                <Panel title="Review a correction request">
                  <p className="muted">
                    Approving a correction replaces the original certificate
                    and issues a new one.
                  </p>

                  <form onSubmit={reviewCorrection}>
                    <Field
                      label="Correction request ID"
                      value={correctionId}
                      onChange={setCorrectionId}
                      placeholder="Enter correction request UUID"
                    />

                    <label className="field">
                      <span>Decision</span>
                      <select
                        value={correctionDecision}
                        onChange={(event) =>
                          setCorrectionDecision(event.target.value)
                        }
                      >
                        <option value="APPROVED">Approve</option>
                        <option value="REJECTED">Reject</option>
                      </select>
                    </label>

                    <Field
                      label="Review remarks"
                      value={correctionRemarks}
                      onChange={setCorrectionRemarks}
                      placeholder="Review remarks"
                      required={correctionDecision === "REJECTED"}
                    />

                    <button className="button button-primary" disabled={busy}>
                      Submit correction decision
                    </button>
                  </form>
                </Panel>
              </>
            )}

            {user && role === "CANDIDATE" && (
              <Panel title="Request a certificate correction">
                <p className="muted">
                  Submit a name correction request for your own valid
                  certificate. State administration must approve it.
                </p>

                <form onSubmit={submitCorrection}>
                  <Field
                    label="Certificate number"
                    value={correctionNumber}
                    onChange={setCorrectionNumber}
                    placeholder="SP-2026-..."
                  />

                  <Field
                    label="Correct full name"
                    value={proposedName}
                    onChange={setProposedName}
                    placeholder="Enter the correct name"
                  />

                  <Field
                    label="Reason for correction"
                    value={correctionReason}
                    onChange={setCorrectionReason}
                    placeholder="Explain the correction"
                  />

                  <button className="button button-primary" disabled={busy}>
                    Submit correction request
                  </button>
                </form>
              </Panel>
            )}

            {user &&
              ![
                "CENTRE_ADMIN",
                "DISTRICT_OFFICER",
                "STATE_ADMIN",
                "CANDIDATE",
              ].includes(role) && (
                <Panel title="Account access">
                  <p>
                    Your account role ({role}) does not have a configured
                    workspace in this version.
                  </p>
                </Panel>
              )}
          </div>

          <aside className="side-column">
            <Panel title="Workspace">
              {user ? (
                <div className="account-card">
                  <div className="avatar">
                    {user.name.charAt(0).toUpperCase()}
                  </div>
                  <strong>{user.name}</strong>
                  <span>{user.email}</span>
                  <span className="role-pill">
                    {role.replaceAll("_", " ")}
                  </span>
                </div>
              ) : (
                <div className="account-card">
                  <div className="avatar">?</div>
                  <strong>Guest access</strong>
                  <span>
                    Public verification is available without login.
                  </span>
                </div>
              )}
            </Panel>

            <Panel title="Platform workflow">
              <ol className="workflow">
                <li>
                  <span>01</span>
                  <div>
                    <strong>Batch submission</strong>
                    <small>Centre uploads candidate records.</small>
                  </div>
                </li>

                <li>
                  <span>02</span>
                  <div>
                    <strong>District review</strong>
                    <small>Two distinct officers approve.</small>
                  </div>
                </li>

                <li>
                  <span>03</span>
                  <div>
                    <strong>State approval</strong>
                    <small>Final decision and issuance.</small>
                  </div>
                </li>

                <li>
                  <span>04</span>
                  <div>
                    <strong>Certificate verification</strong>
                    <small>Public validity checks.</small>
                  </div>
                </li>
              </ol>
            </Panel>

            <div className="security-note">
              <strong>Secure by design</strong>
              <p>
                Role-based access, recorded decisions, versioned course rules
                and certificate lifecycle tracking.
              </p>
            </div>
          </aside>
        </div>
      </main>

      <footer className="footer">
        SkillPass · Navodaya Skills Mission · Certificate Issuance and
        Verification
      </footer>
    </div>
  );
}

export default App;
