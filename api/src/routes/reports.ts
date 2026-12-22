import { Router } from 'express';

import authUser from '@/middleware/authUser';
import loadProject from '@/middleware/loadProject';
import checkFeature from '@/middleware/checkFeature';
import { downloadReportFileController } from '@/controllers/records';
import {
  createTemplateController,
  deleteReportController,
  deleteTemplateController,
  downloadReportController,
  duplicateTemplateController,
  generateReportController,
  getReportController,
  getTemplateController,
  getTemplateVersionController,
  listDefaultTemplatesController,
  listReportsController,
  listLabelsController,
  listReportPortalsController,
  listTemplatesController,
  listTemplateVersionsController,
  regenerateReportController,
  retainedReportsController,
  setLabelController,
  updateTemplateController
} from '@/controllers/reports';

const router = Router({ mergeParams: true });

// Without the reports feature, nothing is readable, but existing reports are
// kept.
router.use(authUser, loadProject);

// Exempt from the feature check: delete dialogs always need the count.
router.get('/retained', retainedReportsController);

router.use(checkFeature('reports'));

router.get('/templates', listTemplatesController);
router.get('/templates/defaults', listDefaultTemplatesController);
router.post('/templates', createTemplateController);
router.get('/templates/:templateId', getTemplateController);
router.get('/templates/:templateId/versions', listTemplateVersionsController);
router.get(
  '/templates/:templateId/versions/:version',
  getTemplateVersionController
);
router.patch('/templates/:templateId', updateTemplateController);
router.delete('/templates/:templateId', deleteTemplateController);
router.post('/templates/:templateId/duplicate', duplicateTemplateController);
router.post('/templates/:templateId/generate', generateReportController);

router.get('/labels', listLabelsController);
router.get('/portals', listReportPortalsController);
router.put('/labels', setLabelController);

router.get('/', listReportsController);
router.get('/:reportId', getReportController);
router.get('/:reportId/download', downloadReportController);
router.get('/:reportId/files/:fileId/download', downloadReportFileController);
router.post('/:reportId/regenerate', regenerateReportController);
router.delete('/:reportId', deleteReportController);

export default router;
