import { Link } from 'react-router-dom';

export default function TemplateManagement() {
  return (
    <div className="page">
      <div className="page-header">
        <Link to="/owner" className="back-link">
          ← Owner
        </Link>
        <h1>Cash Memo Template</h1>
        <p className="muted">The supplied Shree Laundry PDF is used for invoice output.</p>
      </div>

      <div className="info-box">
        Invoice numbers, dates, party names, rates, quantities, and line amounts are written
        into the matching printed fields. Item rows follow the memo's printed row numbers;
        the total is placed in its printed Total row. The old image-based template and manual
        position controls are no longer used.
      </div>

    </div>
  );
}
