import { CouriersCards } from '../../../../src/reports/cards.tsx';
import {
  renderReportPage,
  reportMetadata,
  type ReportSearchParams,
} from '../../../../src/reports/report-page.tsx';

export const generateMetadata = () => reportMetadata('couriers');

export default function ReportsCouriersPage({
  searchParams,
}: {
  readonly searchParams: ReportSearchParams;
}) {
  return renderReportPage({
    pageId: 'couriers',
    searchParams,
    children: (cards) => <CouriersCards {...cards} />,
  });
}
