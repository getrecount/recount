// Sends the emails scheduled reports queue in report_deliveries. The report
// worker may have no internet access, so the API does it.

import { reportDeliveries } from 'db';
import type { DeliveryAudience, DeliveryPayload } from 'reports';

import db from './database';
import { createOutbox, startSending } from './emailOutbox';
import { sendReportDelivery } from './email';

const NAME = 'Report email';

export type ClaimedDelivery = {
  id: string;
  audience: DeliveryAudience;
  email: string;
  payload: DeliveryPayload;
};

export function createReportDeliveries(deps: {
  db: typeof db;
  send: (delivery: ClaimedDelivery) => Promise<void>;
}) {
  return createOutbox({
    db: deps.db,
    table: reportDeliveries,
    name: NAME,
    send: (row) => deps.send(row as ClaimedDelivery)
  });
}

const { sendDue } = createReportDeliveries({ db, send: sendReportDelivery });

export const startReportEmails = () => startSending(NAME, sendDue);
