import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, FileUp, ShieldAlert, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input, Select } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import { useAuth } from "@/context/AuthContext";
import { apiClient, type ApiClientError } from "@/services/apiClient";
import * as driverService from "@/services/driverService";
import { formatIstDateTime } from "@/utils/format";

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = ["image/jpeg", "image/png", "application/pdf"];

export function DocumentUploadPanel({
  entityType,
  entityId,
  allowedCategories,
  title = "Private Verification Documents",
}: {
  entityType: "driver" | "vehicle" | "operator";
  entityId: string;
  allowedCategories: Array<{
    value:
      | "driving_license"
      | "vehicle_rc"
      | "commercial_permit"
      | "insurance_certificate"
      | "operator_registration"
      | "vehicle_photo";
    label: string;
  }>;
  title?: string;
}) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [category, setCategory] = useState(allowedCategories[0].value);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [clientError, setClientError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewMime, setPreviewMime] = useState<string>("");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const docsQuery = useQuery({
    queryKey: ["my-verification-documents", user?.id],
    queryFn: () => driverService.fetchMyVerificationDocuments(1, 50),
    enabled: Boolean(user),
  });

  const uploadMutation = useMutation({
    mutationFn: driverService.uploadVerificationDocument,
    onSuccess: () => {
      setSelectedFile(null);
      setClientError(null);
      void queryClient.invalidateQueries({
        queryKey: ["my-verification-documents", user?.id],
      });
      void queryClient.invalidateQueries({ queryKey: ["driver-verification", user?.id] });
    },
  });

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setClientError(null);
    const file = e.target.files?.[0] ?? null;
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (!ALLOWED_TYPES.includes(file.type)) {
      setClientError("Unsupported file type. Upload JPEG, PNG, or PDF only.");
      setSelectedFile(null);
      return;
    }
    if (file.size > MAX_BYTES) {
      setClientError("File exceeds 5 MB limit.");
      setSelectedFile(null);
      return;
    }
    setSelectedFile(file);
  };

  const handleUpload = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      setClientError("Select a JPEG, PNG, or PDF document before uploading.");
      return;
    }
    const fd = new FormData();
    fd.append("file", selectedFile);
    fd.append("entityType", entityType);
    fd.append("entityId", entityId);
    fd.append("documentCategory", category);
    uploadMutation.mutate(fd);
  };

  const handleOpenPreview = async (docId: string, mimeType: string) => {
    setPreviewError(null);
    try {
      const access = await driverService.fetchDocumentSignedAccess(docId);
      const tokenQuery = access.accessPath.split("/api/v1")[1];
      const blobResp = await apiClient.get(tokenQuery, { responseType: "blob" });
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      const objUrl = URL.createObjectURL(blobResp.data as Blob);
      setPreviewUrl(objUrl);
      setPreviewMime(mimeType);
      setPreviewOpen(true);
    } catch (err) {
      setPreviewError(
        err instanceof Error ? err.message : "Unable to load signed document preview."
      );
    }
  };

  const closePreview = () => {
    setPreviewOpen(false);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
  };

  const entityDocs =
    docsQuery.data?.documents.filter(
      (d) => d.entityType === entityType && d.entityId === entityId
    ) ?? [];

  return (
    <Card className="space-y-4">
      <CardHeader>
        <div className="flex items-center gap-2">
          <FileUp className="h-4 w-4 text-primary" />
          <CardTitle>{title}</CardTitle>
        </div>
        <p className="text-xs text-muted">
          Allowed: JPEG, PNG, PDF (max 5 MB). Files are stored privately with magic-byte verification and short-lived signed access. Platform review is not government-backed verification.
        </p>
      </CardHeader>

      {clientError && <Alert variant="error">{clientError}</Alert>}
      {uploadMutation.isError && (
        <Alert variant="error" title="Upload rejected">
          {(uploadMutation.error as ApiClientError).message}
        </Alert>
      )}
      {uploadMutation.isSuccess && (
        <Alert variant="success" title="Document uploaded privately">
          {uploadMutation.data.storageProvider === "local_private_dev"
            ? "Stored in isolated local private dev storage (Supabase credentials not connected in this environment)."
            : "Uploaded to private storage."}
        </Alert>
      )}
      {previewError && <Alert variant="error">{previewError}</Alert>}

      <form onSubmit={handleUpload} className="grid gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor={`doc-cat-${entityId}`} className="block text-xs font-medium">
            Document category
          </label>
          <Select
            id={`doc-cat-${entityId}`}
            value={category}
            onChange={(e) =>
              setCategory(e.target.value as (typeof allowedCategories)[number]["value"])
            }
            className="mt-1.5"
          >
            {allowedCategories.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </Select>
        </div>

        <div>
          <label htmlFor={`doc-file-${entityId}`} className="block text-xs font-medium">
            File (JPEG, PNG, PDF)
          </label>
          <Input
            id={`doc-file-${entityId}`}
            type="file"
            accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
            onChange={handleFileChange}
            className="mt-1.5 text-xs"
          />
        </div>

        <div className="flex items-end">
          <Button
            type="submit"
            className="w-full"
            disabled={uploadMutation.isPending}
          >
            <Upload className="h-4 w-4" />
            {uploadMutation.isPending ? "Uploading..." : "Upload Document"}
          </Button>
        </div>
      </form>

      <div className="space-y-2 border-t border-border pt-4">
        <p className="text-xs font-semibold">Uploaded Documents ({entityDocs.length})</p>
        {docsQuery.isLoading ? (
          <Skeleton className="h-14 w-full" />
        ) : docsQuery.isError ? (
          <ErrorState
            message={(docsQuery.error as ApiClientError).message}
            onRetry={() => void docsQuery.refetch()}
          />
        ) : entityDocs.length === 0 ? (
          <EmptyState
            title="No documents uploaded yet"
            description="Upload required documents before submitting for administrator review."
          />
        ) : (
          <div className="space-y-2">
            {entityDocs.map((doc) => (
              <div
                key={doc.id}
                className="flex flex-col justify-between gap-2 rounded-xl border border-border bg-background p-3 sm:flex-row sm:items-center"
              >
                <div className="space-y-0.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{doc.documentCategory}</span>
                    <Badge
                      variant={
                        doc.verificationStatus === "approved"
                          ? "success"
                          : doc.verificationStatus === "rejected"
                            ? "error"
                            : "warning"
                      }
                    >
                      {doc.verificationStatus}
                    </Badge>
                    <Badge variant="default">{doc.storageProvider}</Badge>
                  </div>
                  <p className="text-[11px] text-muted">
                    {doc.mimeType} · {(doc.sizeBytes / 1024).toFixed(1)} KB ·{" "}
                    {formatIstDateTime(doc.uploadedAtUtc)}
                  </p>
                  {doc.rejectionReason && (
                    <p className="text-[11px] text-error">
                      Rejection reason: {doc.rejectionReason}
                    </p>
                  )}
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleOpenPreview(doc.id, doc.mimeType)}
                >
                  <Eye className="h-3.5 w-3.5" />
                  Signed Preview
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>

      <Modal
        open={previewOpen}
        onClose={closePreview}
        title="Private Verification Document Preview"
        description="Retrieved using a short-lived signed access token; object URL is revoked when closed."
      >
        {previewUrl && previewMime.startsWith("image/") ? (
          <img
            src={previewUrl}
            alt="Verification document preview"
            className="max-h-[60vh] w-full rounded-lg border border-border object-contain"
          />
        ) : previewUrl ? (
          <div className="space-y-3 text-xs">
            <div className="flex items-center gap-2 text-muted">
              <ShieldAlert className="h-4 w-4 text-primary" />
              <span>PDF document fetched via private signed token.</span>
            </div>
            <a
              href={previewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex rounded-lg bg-primary px-4 py-2 font-medium text-primary-foreground"
            >
              Open PDF in New Tab
            </a>
          </div>
        ) : null}
      </Modal>
    </Card>
  );
}
