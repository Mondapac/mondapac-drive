import { DispatchCards } from '../../../../src/reports/cards.tsx';
import {
  renderReportPage,
  reportMetadata,
  type ReportSearchParams,
} from '../../../../src/reports/report-page.tsx';

export const generateMetadata = () => reportMetadata('dispatch');

export default function ReportsDispatchPage({
  searchParams,
}: {
  readonly searchParams: ReportSearchParams;
}) {
  return renderReportPage({
    pageId: 'dispatch',
    searchParams,
    children: (cards) => <DispatchCards {...cards} />,
  });
}
