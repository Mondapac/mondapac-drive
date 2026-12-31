import { MoneyCards } from '../../../../src/reports/cards.tsx';
import {
  renderReportPage,
  reportMetadata,
  type ReportSearchParams,
} from '../../../../src/reports/report-page.tsx';

export const generateMetadata = () => reportMetadata('money');

export default function ReportsMoneyPage({
  searchParams,
}: {
  readonly searchParams: ReportSearchParams;
}) {
  return renderReportPage({
    pageId: 'money',
    searchParams,
    children: (cards) => <MoneyCards {...cards} />,
  });
}
