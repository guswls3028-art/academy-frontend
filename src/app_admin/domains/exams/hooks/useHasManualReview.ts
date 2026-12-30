import { useQuery } from "@tanstack/react-query";
import { fetchSegmentationReview } from "../api/segmentationReview";
import { adminExamsQueryKeys } from "../queryKeys";

/** Observe the review panel's result without starting another signed URL fetch. */
export function useHasManualReview(examId?: number | null) {
  return useQuery({
    queryKey: adminExamsQueryKeys.segmentationReview(examId ?? 0),
    queryFn: () => fetchSegmentationReview(examId ?? 0),
    enabled: false,
    select: review => review.existing_question_numbers.length > 0 || review.items.some(item => item.manual_images),
  }).data === true;
}
