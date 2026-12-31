import { ServiceCards } from '../../../../src/reports/cards.tsx';
import {
  renderReportPage,
  reportMetadata,
  type ReportSearchParams,
} from '../../../../src/reports/report-page.tsx';

export const generateMetadata = () => reportMetadata('service');

export default function ReportsServicePage({
  searchParams,
}: {
  readonly searchParams: ReportSearchParams;
}) {
  return renderReportPage({
    pageId: 'service',
    searchParams,
    children: (cards) => <ServiceCards {...cards} />,
  });
}
