import { feedbackFactsOf } from '../../delivery/contracts/delivery-feedback-facts.contract';

// Violation: only feedback may import delivery's ungated feedback facts.
export const facts = feedbackFactsOf;
