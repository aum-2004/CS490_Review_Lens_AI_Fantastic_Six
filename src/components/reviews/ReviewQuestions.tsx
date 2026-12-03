"use client";

import { useLayoutEffect, useId, useRef, useState, type ComponentType } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { CircleAlert } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Textarea } from "@/components/ui/Textarea";
import {
  Form,
  FormField,
  FormItem,
  FormLabel,
  FormControl,
  FormMessage,
} from "@/components/ui/Form";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/Alert";
import { Spinner } from "@/components/shared/Spinner";
import {
  askReviewQuestion,
  ReviewQuestionError,
  type ReviewAnswer,
} from "@/lib/api/review-questions";
import { reviewQuestionSchema } from "@/lib/validation/review-question";
import { buildCitationView, type CitableReview } from "@/lib/qa/citations";
import { CitedAnswer } from "./CitedAnswer";
import { QaHistory } from "./QaHistory";

type Props = {
  userId: string;
  targetId: string;
  targetName: string;
  reviewsAvailable: boolean;
  unavailableMessage?: string;
  /** The active target's already-loaded reviews, used only to label citations. */
  reviews?: readonly CitableReview[];
  /** Client-side integration slot for S3-008's separately owned clear button. */
  historyActions?: ComponentType<HistoryActionControls>;
};

export type HistoryActionControls = {
  targetId: string;
  disabled: boolean;
  /** Run DELETE inside this guard, before sending it. False means busy or no longer active. */
  runClear: (deleteHistory: (signal: AbortSignal) => Promise<unknown>) => Promise<boolean>;
};

const outcomeLabels = {
  answered: "ReviewLens response",
  insufficient_evidence: "Insufficient review evidence",
  out_of_scope: "Outside the active reviews",
};

export function ReviewQuestions(props: Props) {
  const { bfcacheId } = useRouter();
  // Scope state to the verified account as well as the target and navigation.
  // Back/forward restores bfcacheId; Activity cleanup below handles that transition.
  return (
    <QuestionForm
      key={`${props.userId}:${props.targetId}:${bfcacheId}:${props.reviewsAvailable}`}
      {...props}
    />
  );
}

function QuestionForm({
  targetId,
  targetName,
  reviewsAvailable,
  reviews = [],
  historyActions: HistoryActions,
  unavailableMessage = "No saved reviews are available for this target. Complete ingestion in the Ingestion panel before asking ReviewLens questions.",
}: Props) {
  const router = useRouter();
  const questionHelpId = useId();
  const questionKeyboardHelpId = useId();
  const unavailableHelpId = useId();
  const questionDescription = reviewsAvailable
    ? `${questionHelpId} ${questionKeyboardHelpId}`
    : `${questionHelpId} ${questionKeyboardHelpId} ${unavailableHelpId}`;
  const request = useRef<AbortController | null>(null);
  const clearRequest = useRef<AbortController | null>(null);
  const active = useRef(false);
  const [pending, setPending] = useState(false);
  const [clearPending, setClearPending] = useState(false);
  const [answer, setAnswer] = useState<ReviewAnswer | null>(null);
  const [answeredQuestion, setAnsweredQuestion] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [historyRevision, setHistoryRevision] = useState(0);
  const form = useForm<{ question: string }>({
    resolver: zodResolver(reviewQuestionSchema),
    defaultValues: { question: "" },
  });

  // Never render a response for any target other than the active one.
  const view =
    answer &&
    answer.targetId === targetId &&
    (answer.outcome !== "answered" || answer.citedReviewIds.length > 0)
      ? buildCitationView(targetId, answer.answer, answer.citedReviewIds, reviews)
      : null;

  const { reset } = form;
  const runClear = async (deleteHistory: (signal: AbortSignal) => Promise<unknown>) => {
    // Acquire synchronously before DELETE starts, including before React renders disabled controls.
    if (!active.current || request.current || clearRequest.current) return false;
    const controller = new AbortController();
    clearRequest.current = controller;
    setClearPending(true);
    try {
      await deleteHistory(controller.signal);
      if (clearRequest.current !== controller || controller.signal.aborted) return false;
      setAnswer(null);
      setAnsweredQuestion("");
      setError(null);
      setHistoryRevision((revision) => revision + 1);
      return true;
    } catch (cause) {
      if (clearRequest.current !== controller || controller.signal.aborted) return false;
      throw cause; // S3-008 owns safe DELETE error presentation; preserve history on failure.
    } finally {
      if (clearRequest.current === controller) {
        clearRequest.current = null;
        setClearPending(false);
      }
    }
  };
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      clearRequest.current?.abort();
      clearRequest.current = null;
      setClearPending(false);
      request.current?.abort();
      request.current = null;
      // Activity preserves hidden pages; clear all transient Q&A state before restoration.
      setAnswer(null);
      setAnsweredQuestion("");
      setError(null);
      setPending(false);
      reset({ question: "" });
    };
  }, [reset]);

  const submit = async ({ question }: { question: string }) => {
    if (!active.current || request.current || clearRequest.current || !reviewsAvailable) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    // The provider now has separate 30s counting and generation deadlines.
    const timeout = setTimeout(() => controller.abort(), 75_000);
    setAnswer(null);
    setError(null);
    try {
      const result = await askReviewQuestion(targetId, question, controller.signal);
      if (controller.signal.aborted || request.current !== controller) return;
      setAnsweredQuestion(question);
      setAnswer(result);
    } catch (cause) {
      // Unmount aborts must not affect the newly selected workspace.
      if (request.current !== controller) return;
      if (cause instanceof ReviewQuestionError && cause.fieldErrors?.question) {
        form.setError(
          "question",
          { type: "server", message: cause.fieldErrors.question },
          { shouldFocus: true },
        );
        return;
      }
      if (cause instanceof ReviewQuestionError && cause.code === "AUTHENTICATION_REQUIRED") {
        router.replace(`/login?next=${encodeURIComponent(`/analysis-targets/${targetId}`)}`);
      }
      setError(
        cause instanceof ReviewQuestionError
          ? cause.message
          : "We couldn't answer your question. Please try again.",
      );
    } finally {
      clearTimeout(timeout);
      // Old requests must not clear a newer request after Activity restoration.
      if (request.current === controller) {
        request.current = null;
        setPending(false);
      }
    }
  };

  return (
    <Card className="space-y-4" aria-label="Review questions">
      <p className="text-[11px] font-bold uppercase tracking-[1.5px] text-muted-foreground">
        Review intelligence
      </p>
      <h2 className="text-lg font-semibold">Ask ReviewLens</h2>
      <p className="rounded-lg bg-accent px-3 py-3 text-xs text-accent-foreground">
        Questions are answered only from this target&apos;s saved Google Maps reviews. That is the
        current dataset: the deduplicated union of every review collected so far. A successful
        collection can still create a dataset larger than Q&amp;A supports; this depends on the
        serialized evidence size, not only the review count. The reviews remain saved and available
        for browsing and export.
      </p>
      <p id={questionHelpId} className="max-w-prose break-words text-sm text-muted-foreground">
        Active target: <span className="font-medium text-foreground">{targetName}</span> · Google
        Maps. Ask questions about this target&apos;s saved reviews. Each account can make 30
        attempts within 24 hours. Failed answer-service attempts also count.
      </p>
      {!reviewsAvailable && (
        <Alert role="status">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>Review questions unavailable</AlertTitle>
          <AlertDescription id={unavailableHelpId}>{unavailableMessage}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap gap-2">
        {["What stands out?", "What do customers praise?", "What could be improved?"].map(
          (question) => (
            <Button
              key={question}
              variant="outline"
              disabled={!reviewsAvailable || pending || clearPending}
              onClick={() => {
                form.setValue("question", question, { shouldValidate: true });
                form.setFocus("question");
              }}
            >
              {question}
            </Button>
          ),
        )}
      </div>
      <Form {...form}>
        <form
          className="space-y-4"
          noValidate
          onSubmit={(event) => void form.handleSubmit(submit)(event)}
          aria-busy={pending || clearPending}
        >
          <p className="text-sm text-muted-foreground">* Required</p>
          <FormField
            control={form.control}
            name="question"
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  Question <span aria-hidden="true">*</span>
                </FormLabel>
                <FormControl aria-describedby={questionDescription}>
                  <Textarea
                    {...field}
                    aria-required="true"
                    disabled={!reviewsAvailable}
                    readOnly={pending || clearPending}
                    placeholder="What do reviewers like about this business?"
                    onKeyDown={(event) => {
                      if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing)
                        return;
                      event.preventDefault();
                      if (reviewsAvailable && !pending && !clearPending)
                        event.currentTarget.form?.requestSubmit();
                    }}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <p id={questionKeyboardHelpId} className="text-xs text-muted-foreground">
            Enter to ask. Shift+Enter for a new line.
          </p>
          {clearPending && (
            <p role="status" className="text-sm text-muted-foreground">
              Clearing Q&amp;A history. Please wait before asking another question.
            </p>
          )}
          {error && (
            <Alert variant="destructive">
              <CircleAlert aria-hidden="true" />
              <AlertTitle>Question not answered</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div className="flex justify-end">
            <Button
              type="submit"
              className="w-40"
              disabled={!reviewsAvailable || pending || clearPending}
              aria-describedby={reviewsAvailable ? undefined : unavailableHelpId}
            >
              {pending ? (
                <>
                  <Spinner /> Asking…
                </>
              ) : (
                "Ask question"
              )}
            </Button>
          </div>
        </form>
      </Form>
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="space-y-3 border-l-2 border-primary pl-4"
      >
        {pending && (
          <p className="break-words text-sm text-muted-foreground">
            ReviewLens is processing your question for {targetName}…
          </p>
        )}
        {answer && view && !pending && (
          <>
            <h3 className="text-lg font-medium">{outcomeLabels[answer.outcome]}</h3>
            <p className="max-w-prose break-words text-sm text-muted-foreground">
              Question: {answeredQuestion}
            </p>
            {answer.outcome === "answered" ? (
              <CitedAnswer view={view} />
            ) : (
              <p className="max-w-prose whitespace-pre-wrap break-words">{view.text}</p>
            )}
            {answer.historySaved === false && (
              <p className="text-xs text-muted-foreground">
                {answer.historyFull
                  ? "This analysis's Q&A history is full, so this response wasn't saved."
                  : "This response wasn't saved to the analysis's Q&A history."}
              </p>
            )}
          </>
        )}
      </div>
      <QaHistory
        key={`${answer?.historyId ?? "saved"}:${historyRevision}`}
        targetId={targetId}
        reviews={reviews}
        currentHistoryId={answer?.historyId}
        initiallyEmpty={historyRevision > 0 && answer === null}
        canAsk={reviewsAvailable}
        actions={
          HistoryActions ? (
            <HistoryActions
              targetId={targetId}
              disabled={pending || clearPending}
              runClear={runClear}
            />
          ) : null
        }
      />
    </Card>
  );
}
