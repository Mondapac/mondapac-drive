// The ungated read of a delivery's feedback facts and proof photo (handoff 95), for feedback only
// (dependency rule `delivery-feedback-facts-are-for-feedback`). Not exported by index.ts.
export {
  DeliveryFeedbackFacts,
  type DeliveryFeedbackFact,
  type DeliveryProofPhotoBytes,
} from '../application/use-cases/delivery-feedback-facts.use-case';
