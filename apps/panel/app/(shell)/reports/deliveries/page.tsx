import { DeliveriesCards } from '../../../../src/reports/cards.tsx';
import {
  renderReportPage,
  reportMetadata,
  type ReportSearchParams,
} from '../../../../src/reports/report-page.tsx';

export const generateMetadata = () => reportMetadata('deliveries');

export default function ReportsDeliveriesPage({
  searchParams,
}: {
  readonly searchParams: ReportSearchParams;
}) {
  return renderReportPage({
    pageId: 'deliveries',
    searchParams,
    aiSummary: true,
    children: (cards) => <DeliveriesCards {...cards} />,
  });
}
