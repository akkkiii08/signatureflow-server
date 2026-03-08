const Document = require('../models/Document');
const { createAuditLog } = require('../middleware/audit');
const { getPDFPageCount } = require('../services/pdfService');
const { v4: uuidv4 } = require('uuid');
const { sendSigningRequest } = require('../services/emailService');
const path = require('path');
const fs = require('fs');

exports.uploadDocument = async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'PDF file required' });
    const { title, signerEmail, signerName, message } = req.body;
    const filePath = req.file.path;
    const pageCount = await getPDFPageCount(filePath);
    const doc = await Document.create({
      title: title || req.file.originalname.replace('.pdf', ''),
      originalName: req.file.originalname,
      filePath: req.file.path,
      fileSize: req.file.size,
      owner: req.user._id,
      signerEmail,
      signerName,
      message,
      pageCount,
    });
    await createAuditLog({
      document: doc._id,
      action: 'document_created',
      actor: req.user._id,
      actorEmail: req.user.email,
      actorName: req.user.name,
      ipAddress: req.clientIP || req.ip,
      userAgent: req.headers['user-agent'],
    });
    res.status(201).json({ document: doc });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.getDocuments = async (req, res) => {
  try {
    const { status, page = 1, limit = 20 } = req.query;
    const filter = { owner: req.user._id };
    if (status && status !== 'all') filter.status = status;
    const docs = await Document.find(filter)
      .sort({ createdAt: -1 })
      .limit(limit * 1)
      .skip((page - 1) * limit);
    const total = await Document.countDocuments(filter);
    const stats = await Document.aggregate([
      { $match: { owner: req.user._id } },
      { $group: { _id: '$status', count: { $sum: 1 } } }
    ]);
    res.json({ documents: docs, total, stats });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.getDocument = async (req, res) => {
  try {
    const doc = await Document.findOne({ _id: req.params.id, owner: req.user._id }).populate('owner', 'name email');
    if (!doc) return res.status(404).json({ message: 'Document not found' });
    await createAuditLog({
      document: doc._id,
      action: 'document_viewed',
      actor: req.user._id,
      actorEmail: req.user.email,
      actorName: req.user.name,
      ipAddress: req.clientIP || req.ip,
      userAgent: req.headers['user-agent'],
    });
    res.json({ document: doc });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.updateSignatureFields = async (req, res) => {
  try {
    const { fields } = req.body;
    const doc = await Document.findOne({ _id: req.params.id, owner: req.user._id });
    if (!doc) return res.status(404).json({ message: 'Document not found' });
    doc.signatureFields = fields;
    await doc.save();
    res.json({ document: doc });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.generateSigningLink = async (req, res) => {
  try {
    const doc = await Document.findOne({ _id: req.params.id, owner: req.user._id });
    if (!doc) return res.status(404).json({ message: 'Document not found' });
    if (doc.signatureFields.length === 0) return res.status(400).json({ message: 'Add signature fields first' });
    const token = uuidv4();
    doc.signingToken = token;
    doc.tokenExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days
    doc.status = 'pending';
    if (req.body.signerEmail) doc.signerEmail = req.body.signerEmail;
    if (req.body.signerName) doc.signerName = req.body.signerName;
    if (req.body.message) doc.message = req.body.message;
    await doc.save();
    const signingLink = `${process.env.CLIENT_URL}/sign/${token}`;
    await createAuditLog({
      document: doc._id,
      action: 'signing_link_generated',
      actor: req.user._id,
      actorEmail: req.user.email,
      actorName: req.user.name,
      ipAddress: req.clientIP || req.ip,
      metadata: { signerEmail: doc.signerEmail },
    });
    // Send email if signer email provided
    if (doc.signerEmail) {
      await sendSigningRequest({
        to: doc.signerEmail,
        signerName: doc.signerName,
        ownerName: req.user.name,
        documentTitle: doc.title,
        signingLink,
        message: doc.message,
      }).catch(e => console.error('Email error:', e));
    }
    res.json({ signingLink, token, document: doc });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.deleteDocument = async (req, res) => {
  try {
    const doc = await Document.findOne({ _id: req.params.id, owner: req.user._id });
    if (!doc) return res.status(404).json({ message: 'Document not found' });
    // Delete files
    [doc.filePath, doc.signedFilePath].forEach(fp => {
      if (fp && fs.existsSync(fp)) fs.unlinkSync(fp);
    });
    await doc.deleteOne();
    res.json({ message: 'Document deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.downloadDocument = async (req, res) => {
  try {
    const doc = await Document.findOne({ _id: req.params.id, owner: req.user._id });
    if (!doc) return res.status(404).json({ message: 'Document not found' });
    const filePath = doc.signedFilePath || doc.filePath;
    if (!fs.existsSync(filePath)) return res.status(404).json({ message: 'File not found' });
    await createAuditLog({
      document: doc._id,
      action: 'document_downloaded',
      actor: req.user._id,
      ipAddress: req.clientIP || req.ip,
    });
    res.download(filePath, `${doc.title}.pdf`);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};
