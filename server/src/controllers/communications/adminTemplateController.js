const templateService = require('../../services/communications/templateService');
const { logAudit } = require('../../services/auditService');

exports.getTemplates = async (req, res) => {
  try {
    const { category } = req.query;
    const templates = await templateService.getTemplates(category);
    res.json(templates);
  } catch (error) {
    console.error('Error fetching templates:', error);
    res.status(500).json({ error: 'Failed to fetch message templates' });
  }
};

exports.createTemplate = async (req, res) => {
  try {
    const { name, category, subject, content, variables } = req.body;
    if (!name || !content) {
      return res.status(400).json({ error: 'Name and content are required' });
    }
    const template = await templateService.createTemplate({
      name,
      category,
      subject,
      content,
      variables,
      createdById: req.user.id
    });
    await logAudit({
      adminId: req.user.id,
      action: 'CREATE_COMMUNICATION_TEMPLATE',
      resource: 'CommunicationTemplate',
      resourceId: template.id,
      newValue: JSON.stringify({ name: template.name, category: template.category }),
      ipAddress: req.ip,
    });
    res.status(201).json(template);
  } catch (error) {
    console.error('Error creating template:', error);
    res.status(500).json({ error: 'Failed to create template' });
  }
};

exports.updateTemplate = async (req, res) => {
  try {
    const { id } = req.params;
    const template = await templateService.updateTemplate(id, req.body);
    await logAudit({
      adminId: req.user.id,
      action: 'UPDATE_COMMUNICATION_TEMPLATE',
      resource: 'CommunicationTemplate',
      resourceId: id,
      newValue: JSON.stringify({ name: template?.name }),
      ipAddress: req.ip,
    });
    res.json(template);
  } catch (error) {
    console.error('Error updating template:', error);
    res.status(500).json({ error: 'Failed to update template' });
  }
};

exports.deleteTemplate = async (req, res) => {
  try {
    const { id } = req.params;
    await templateService.deleteTemplate(id);
    await logAudit({
      adminId: req.user.id,
      action: 'DELETE_COMMUNICATION_TEMPLATE',
      resource: 'CommunicationTemplate',
      resourceId: id,
      ipAddress: req.ip,
    });
    res.json({ message: 'Template deleted successfully' });
  } catch (error) {
    console.error('Error deleting template:', error);
    res.status(500).json({ error: 'Failed to delete template' });
  }
};
