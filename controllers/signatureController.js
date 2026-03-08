const Document = require('../models/Document');
const Signature = require('../models/Signature');
const { embedSignatureInPDF } = require('../services/pdfService');
const { createAuditLog } = require('../middleware/audit');
const path = require('path');
const fs = require('fs');

exports.saveSignature = async (req, res) => {
  try {
    const { documentId, type, category, data, fontStyle, color, fields } = req.body;
    const doc = await Document.findOne({ _id: documentId, owner: req.user._id });
    if (!doc) return res.status(404).json({ message: 'Document not found' });
    const signature = await Signature.create({
      document: documentId,
      signer: req.user._id,
      signerEmail: req.user.email,
      signerName: req.user.name,
      type, category, data, fontStyle, color, fields,
      ipAddress: req.clientIP || req.ip,
      userAgent: req.headers['user-agent'],
    });
    await createAuditLog({
      document: documentId,
      action: 'signature_placed',
      actor: req.user._id,
      actorEmail: req.user.email,
      actorName: req.user.name,
      ipAddress: req.clientIP || req.ip,
      metadata: { type, category },
    });
    res.status(201).json({ signature });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.getSignatures = async (req, res) => {
  try {
    const doc = await Document.findOne({ _id: req.params.id, owner: req.user._id });
    if (!doc) return res.status(404).json({ message: 'Document not found' });
    const signatures = await Signature.find({ document: req.params.id });
    res.json({ signatures });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.finalizeDocument = async (req, res) => {
  try {
    const { documentId, signatures } = req.body;
    const doc = await Document.findOne({ _id: documentId, owner: req.user._id });
    if (!doc) return res.status(404).json({ message: 'Document not found' });
    const signedPath = await embedSignatureInPDF(doc.filePath, signatures, doc.signatureFields);
    doc.signedFilePath = signedPath;
    doc.status = 'signed';
    doc.completedAt = new Date();
    await doc.save();
    await createAuditLog({
      document: documentId,
      action: 'document_signed',
      actor: req.user._id,
      actorEmail: req.user.email,
      actorName: req.user.name,
      ipAddress: req.clientIP || req.ip,
    });
    res.json({ document: doc, message: 'Document signed successfully' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};
