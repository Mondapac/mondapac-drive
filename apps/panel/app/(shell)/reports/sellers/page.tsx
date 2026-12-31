import { GroupCards } from '../../../../src/reports/cards.tsx';
import {
  renderReportPage,
  reportMetadata,
  type ReportSearchParams,
} from '../../../../src/reports/report-page.tsx';

export const generateMetadata = () => reportMetadata('sellers');

export default function ReportsSellersPage({
  searchParams,
}: {
  readonly searchParams: ReportSearchParams;
}) {
  return renderReportPage({
    pageId: 'sellers',
    searchParams,
    children: (cards) => <GroupCards {...cards} group="sellers" />,
  });
}
