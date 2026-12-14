import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface IMetroSourceImport extends Document {
  importRunId: string;
  sourceId: string;
  publisher: string;
  authority: string;
  license: string;
  datasetVersion: string;
  archiveSha256: string;
  dryRun: boolean;
  status: "validated" | "applied" | "rolled_back" | "failed";
  counts: {
    inserted: number;
    updated: number;
    unchanged: number;
    skippedReviewed: number;
    quarantined: number;
    total: number;
  };
  quarantinedRecords: Array<{ recordKey: string; reason: string }>;
  previousSnapshot: {
    stations: Array<Record<string, unknown>>;
    pickupZones: Array<Record<string, unknown>>;
  };
  executedBy: string;
  executedAtUtc: Date;
}

const metroSourceImportSchema = new Schema<IMetroSourceImport>(
  {
    importRunId: { type: String, required: true },
    sourceId: { type: String, required: true },
    publisher: { type: String, required: true },
    authority: { type: String, required: true },
    license: { type: String, required: true },
    datasetVersion: { type: String, required: true },
    archiveSha256: { type: String, required: true },
    dryRun: { type: Boolean, required: true },
    status: {
      type: String,
      enum: ["validated", "applied", "rolled_back", "failed"],
      required: true,
    },
    counts: {
      inserted: { type: Number, default: 0 },
      updated: { type: Number, default: 0 },
      unchanged: { type: Number, default: 0 },
      skippedReviewed: { type: Number, default: 0 },
      quarantined: { type: Number, default: 0 },
      total: { type: Number, default: 0 },
    },
    quarantinedRecords: {
      type: [
        new Schema(
          {
            recordKey: { type: String, required: true },
            reason: { type: String, required: true },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    previousSnapshot: {
      type: Schema.Types.Mixed,
      default: { stations: [], pickupZones: [] },
    },
    executedBy: { type: String, required: true },
    executedAtUtc: { type: Date, required: true, default: () => new Date() },
  },
  {
    collection: "MetroSourceImports",
    timestamps: false,
  }
);

metroSourceImportSchema.index({ importRunId: 1 }, { unique: true });
metroSourceImportSchema.index({ sourceId: 1, executedAtUtc: -1 });

export const MetroSourceImportModel: Model<IMetroSourceImport> =
  mongoose.models.MetroSourceImport ||
  mongoose.model<IMetroSourceImport>(
    "MetroSourceImport",
    metroSourceImportSchema
  );
