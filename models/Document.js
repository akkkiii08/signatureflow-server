const mongoose = require('mongoose');

const signatureFieldSchema = new mongoose.Schema({
  id: { type: String, required: true },
  type: { type: String, enum: ['signature', 'initials', 'stamp', 'name', 'date', 'text'], default: 'signature' },
  x: { type: Number, required: true },
  y: { type: Number, required: true },
  width: { type: Number, default: 200 },
  height: { type: Number, default: 80 },
  page: { type: Number, default: 1 },
  required: { type: Boolean, default: true },
  label: { type: String },
  value: { type: String },
  signedAt: { type: Date },
});

const documentSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true },
  originalName: { type: String, required: true },
  filePath: { type: String, required: true },
  fileSize: { type: Number },
  mimeType: { type: String, default: 'application/pdf' },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ['pending', 'signed', 'rejected', 'expired'], default: 'pending' },
  signerEmail: { type: String },
  signerName: { type: String },
  signatureFields: [signatureFieldSchema],
  signedFilePath: { type: String },
  signingToken: { type: String, unique: true, sparse: true },
  tokenExpiry: { type: Date },
  rejectionReason: { type: String },
  message: { type: String },
  pageCount: { type: Number, default: 1 },
  completedAt: { type: Date },
  expiresAt: { type: Date },
}, { timestamps: true });

// Index for faster queries
documentSchema.index({ owner: 1, status: 1 });
documentSchema.index({ signingToken: 1 });

module.exports = mongoose.model('Document', documentSchema);
