const emailCampaignService = require('../../services/communications/emailCampaignService');
const { logAudit } = require('../../services/auditService');

exports.getCampaigns = async (req, res) => {
  try {
    const campaigns = await emailCampaignService.getCampaigns();
    res.json(campaigns);
  } catch (error) {
    console.error('Error fetching campaigns:', error);
    res.status(500).json({ error: 'Failed to fetch email campaigns' });
  }
};

exports.createCampaign = async (req, res) => {
  try {
    const { title, subject, contentHtml, segment } = req.body;
    if (!title || !subject || !contentHtml) {
      return res.status(400).json({ error: 'Title, subject, and content are required' });
    }
    const campaign = await emailCampaignService.createCampaign({ title, subject, contentHtml, segment });
    await logAudit({
      adminId: req.user.id,
      action: 'CREATE_EMAIL_CAMPAIGN',
      resource: 'EmailCampaign',
      resourceId: campaign.id,
      newValue: JSON.stringify({ title: campaign.title, segment: campaign.segment }),
      ipAddress: req.ip,
    });
    res.status(201).json(campaign);
  } catch (error) {
    console.error('Error creating campaign:', error);
    res.status(500).json({ error: 'Failed to create email campaign' });
  }
};

exports.sendCampaign = async (req, res) => {
  try {
    const { id } = req.params;
    const campaign = await emailCampaignService.sendCampaign(id);
    await logAudit({
      adminId: req.user.id,
      action: 'SEND_EMAIL_CAMPAIGN',
      resource: 'EmailCampaign',
      resourceId: id,
      newValue: JSON.stringify({ status: campaign?.status, recipientCount: campaign?.recipientCount }),
      ipAddress: req.ip,
    });
    res.json({ message: 'Campaign dispatched successfully', campaign });
  } catch (error) {
    console.error('Error sending campaign:', error);
    const isKnown = error.message === 'Campaign not found' || error.message === 'Campaign already sent';
    res.status(isKnown ? 400 : 500).json({ error: isKnown ? error.message : 'Failed to send campaign' });
  }
};

exports.deleteCampaign = async (req, res) => {
  try {
    const { id } = req.params;
    await emailCampaignService.deleteCampaign(id);
    await logAudit({
      adminId: req.user.id,
      action: 'DELETE_EMAIL_CAMPAIGN',
      resource: 'EmailCampaign',
      resourceId: id,
      ipAddress: req.ip,
    });
    res.json({ message: 'Campaign deleted successfully' });
  } catch (error) {
    console.error('Error deleting campaign:', error);
    res.status(500).json({ error: 'Failed to delete campaign' });
  }
};
