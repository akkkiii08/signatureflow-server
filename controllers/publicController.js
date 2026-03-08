const Document = require('../models/Document');
const Signature = require('../models/Signature');
const { embedSignatureInPDF } = require('../services/pdfService');
const { createAuditLog } = require('../middleware/audit');
const path = require('path');
const fs = require('fs');

exports.getDocumentByToken = async (req, res) => {
  try {
    const { token } = req.params;
    const doc = await Document.findOne({ signingToken: token }).populate('owner', 'name email');
    if (!doc) return res.status(404).json({ message: 'Document not found or link invalid' });
    if (doc.status === 'signed') return res.status(410).json({ message: 'Document already signed', status: 'signed' });
    if (doc.status === 'rejected') return res.status(410).json({ message: 'Document was rejected', status: 'rejected' });
    if (doc.tokenExpiry && new Date() > doc.tokenExpiry) {
      doc.status = 'expired';
      await doc.save();
      return res.status(410).json({ message: 'Signing link has expired', status: 'expired' });
    }
    await createAuditLog({
      document: doc._id,
      action: 'document_opened',
      actorEmail: doc.signerEmail,
      actorName: doc.signerName,
      ipAddress: req.headers['x-forwarded-for']?.split(',')[0] || req.ip,
      userAgent: req.headers['user-agent'],
      metadata: { token },
    });
    const docObj = doc.toObject();
    delete docObj.signingToken;
    res.json({ document: docObj });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.signDocumentByToken = async (req, res) => {
  try {
    const { token } = req.params;
    const { signerName, signerEmail, signatures, action, rejectionReason } = req.body;
    const doc = await Document.findOne({ signingToken: token });
    if (!doc) return res.status(404).json({ message: 'Document not found' });
    if (doc.status !== 'pending') return res.status(410).json({ message: 'Document already processed' });
    if (doc.tokenExpiry && new Date() > doc.tokenExpiry) return res.status(410).json({ message: 'Link expired' });

    const ipAddress = req.headers['x-forwarded-for']?.split(',')[0] || req.ip;
    
    if (action === 'reject') {
      doc.status = 'rejected';
      doc.rejectionReason = rejectionReason;
      doc.completedAt = new Date();
      await doc.save();
      await createAuditLog({
        document: doc._id,
        action: 'document_rejected',
        actorEmail: signerEmail || doc.signerEmail,
        actorName: signerName || doc.signerName,
        ipAddress,
        userAgent: req.headers['user-agent'],
        metadata: { rejectionReason },
      });
      return res.json({ message: 'Document rejected', status: 'rejected' });
    }

    // Embed signatures
    const signedPath = await embedSignatureInPDF(doc.filePath, signatures, doc.signatureFields);
    doc.signedFilePath = signedPath;
    doc.status = 'signed';
    doc.signerName = signerName || doc.signerName;
    doc.signerEmail = signerEmail || doc.signerEmail;
    doc.completedAt = new Date();
    doc.signingToken = null; // Expire token
    await doc.save();

    // Save signature records
    for (const sig of signatures) {
      await Signature.create({
        document: doc._id,
        signerEmail: signerEmail || doc.signerEmail,
        signerName: signerName || doc.signerName,
        type: sig.type,
        category: sig.category,
        data: sig.data,
        color: sig.color,
        fields: sig.fields,
        ipAddress,
        userAgent: req.headers['user-agent'],
      });
    }

    await createAuditLog({
      document: doc._id,
      action: 'document_signed',
      actorEmail: signerEmail || doc.signerEmail,
      actorName: signerName || doc.signerName,
      ipAddress,
      userAgent: req.headers['user-agent'],
    });

    res.json({ message: 'Document signed successfully', status: 'signed' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.downloadSignedDocument = async (req, res) => {
  try {
    const { token } = req.params;
    const doc = await Document.findOne({ signingToken: token });
    // Allow download even after signing by matching original doc
    const docByToken = await Document.findOne({ _id: req.params.docId });
    const targetDoc = doc || docByToken;
    if (!targetDoc || !targetDoc.signedFilePath) return res.status(404).json({ message: 'Signed document not found' });
    if (!fs.existsSync(targetDoc.signedFilePath)) return res.status(404).json({ message: 'File not found' });
    res.download(targetDoc.signedFilePath, `signed-${targetDoc.title}.pdf`);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};
