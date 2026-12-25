import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "react-toastify";

import { useGetProjectsDetailQuery, useGetUserDetailsQuery } from "@Api/projects";
import { Button } from "@Components/RadixComponents/Button";
import Modal from "@Components/common/Modal";
import { deleteTaskImageryAndReset } from "@Services/project";
import { m } from "@/paraglide/messages";

const RESETTABLE_STATES = new Set([
  "HAS_IMAGERY",
  "READY_FOR_PROCESSING",
  "IMAGE_PROCESSING_STARTED",
  "IMAGE_PROCESSING_FAILED",
  "IMAGE_PROCESSING_FINISHED",
]);

interface IDeleteTaskImagerySectionProps {
  projectSlug: string;
  projectId: string;
  taskId: string;
  currentState?: string;
  imageCount?: number;
  hasAssets?: boolean;
}

const DeleteTaskImagerySection = ({
  projectSlug,
  projectId,
  taskId,
  currentState,
  imageCount = 0,
  hasAssets = false,
}: IDeleteTaskImagerySectionProps) => {
  const queryClient = useQueryClient();
  const { data: projectData }: any = useGetProjectsDetailQuery(projectSlug);
  const { data: userDetails }: any = useGetUserDetailsQuery();

  const isAuthor =
    !!projectData?.author_id && !!userDetails?.id && projectData.author_id === userDetails.id;
  const isAdmin = !!userDetails?.is_superuser;
  const canDelete = isAuthor || isAdmin;

  const hasDeletableData =
    imageCount > 0 || hasAssets || (!!currentState && RESETTABLE_STATES.has(currentState));
  const isProcessing = currentState === "IMAGE_PROCESSING_STARTED";

  // 0 = closed, 1 = consequences warning, 2 = final confirmation checkbox
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const [acknowledged, setAcknowledged] = useState(false);

  const closeModal = () => {
    setStep(0);
    setAcknowledged(false);
  };

  const { mutate: deleteImagery, isPending } = useMutation({
    mutationFn: deleteTaskImageryAndReset,
    onSuccess: () => {
      toast.success(m.drone_task_delete_imagery_success());
      queryClient.invalidateQueries({ queryKey: ["task-assets-info"] });
      queryClient.invalidateQueries({ queryKey: ["project-task-states"] });
      queryClient.invalidateQueries({ queryKey: ["individual-task"] });
      closeModal();
    },
    onError: (err: any) => {
      toast.error(
        err?.response?.data?.detail || err?.message || m.drone_task_delete_imagery_error(),
      );
    },
  });

  if (!canDelete || !hasDeletableData || !projectId || !taskId) return null;

  const handleConfirmDelete = () => {
    if (!acknowledged || isPending) return;
    deleteImagery({ projectId, taskId });
  };

  return (
    <>
      <div className="naxatw-mt-4 naxatw-rounded-lg naxatw-border naxatw-border-red/30 naxatw-bg-red/5 naxatw-p-4">
        <div className="naxatw-flex naxatw-items-start naxatw-gap-3">
          <span className="material-icons naxatw-text-[1.25rem] naxatw-text-red">
            delete_forever
          </span>
          <div className="naxatw-flex-1">
            <p className="naxatw-text-sm naxatw-font-semibold naxatw-text-red">
              {m.drone_task_delete_imagery_title()}
            </p>
            <p className="naxatw-mt-1 naxatw-text-sm naxatw-text-[#212121]">
              {m.drone_task_delete_imagery_description()}
            </p>
            <div className="naxatw-mt-3">
              <Button
                variant="outline"
                className="naxatw-w-full naxatw-border-red naxatw-bg-white naxatw-text-red hover:naxatw-bg-red hover:naxatw-text-white disabled:naxatw-cursor-not-allowed disabled:naxatw-opacity-60"
                onClick={() => setStep(1)}
                disabled={isPending}
              >
                {m.drone_task_delete_imagery_button()}
              </Button>
            </div>
          </div>
        </div>
      </div>

      <Modal
        show={step === 1}
        title={m.drone_task_delete_imagery_step1_title()}
        onClose={closeModal}
        zIndex={111111}
      >
        <div className="naxatw-flex naxatw-flex-col naxatw-gap-3">
          <p className="naxatw-text-sm naxatw-text-[#212121]">
            {m.drone_task_delete_imagery_step1_body()}
          </p>
          <ul className="naxatw-list-disc naxatw-space-y-1 naxatw-pl-5 naxatw-text-sm naxatw-text-[#212121]">
            <li>{m.drone_task_delete_imagery_impact_images({ count: imageCount })}</li>
            <li>{m.drone_task_delete_imagery_impact_odm()}</li>
            <li>{m.drone_task_delete_imagery_impact_reset()}</li>
          </ul>
          {isProcessing && (
            <p className="naxatw-rounded naxatw-bg-amber-50 naxatw-p-2.5 naxatw-text-sm naxatw-font-medium naxatw-text-amber-900">
              {m.drone_task_delete_imagery_processing_warning()}
            </p>
          )}
          <div className="naxatw-flex naxatw-justify-end naxatw-gap-3 naxatw-pt-2">
            <Button variant="outline" onClick={closeModal}>
              {m.common_cancel()}
            </Button>
            <Button
              className="naxatw-bg-red naxatw-text-white hover:naxatw-opacity-90"
              onClick={() => setStep(2)}
            >
              {m.drone_task_delete_imagery_step1_continue()}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        show={step === 2}
        title={m.drone_task_delete_imagery_step2_title()}
        onClose={closeModal}
        zIndex={111111}
      >
        <div className="naxatw-flex naxatw-flex-col naxatw-gap-3">
          <p className="naxatw-text-sm naxatw-font-semibold naxatw-text-red">
            {m.drone_task_delete_imagery_step2_warning()}
          </p>
          <label className="naxatw-flex naxatw-cursor-pointer naxatw-items-start naxatw-gap-2 naxatw-text-sm naxatw-text-[#212121]">
            <input
              type="checkbox"
              className="naxatw-mt-0.5 naxatw-h-4 naxatw-w-4 naxatw-accent-red"
              checked={acknowledged}
              onChange={(e) => setAcknowledged(e.target.checked)}
              disabled={isPending}
            />
            <span>{m.drone_task_delete_imagery_step2_checkbox()}</span>
          </label>
          <div className="naxatw-flex naxatw-justify-end naxatw-gap-3 naxatw-pt-2">
            <Button variant="outline" onClick={() => setStep(1)} disabled={isPending}>
              {m.drone_task_delete_imagery_back()}
            </Button>
            <Button
              className="naxatw-bg-red naxatw-text-white disabled:naxatw-cursor-not-allowed disabled:naxatw-opacity-60"
              onClick={handleConfirmDelete}
              disabled={!acknowledged || isPending}
            >
              {isPending
                ? m.drone_task_delete_imagery_deleting()
                : m.drone_task_delete_imagery_confirm()}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
};

export default DeleteTaskImagerySection;
