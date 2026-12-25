import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "react-toastify";

import { useGetProjectsDetailQuery, useGetUserDetailsQuery } from "@Api/projects";
import { Button } from "@Components/RadixComponents/Button";
import Modal from "@Components/common/Modal";
import { Input } from "@Components/common/FormUI";
import { deleteTaskImagery } from "@Services/classification";
import { m } from "@/paraglide/messages";

interface IDeleteTaskImagerySectionProps {
  projectSlug: string;
  projectId: string;
  taskId: string;
  taskIndex: string;
}

// Deletes everything uploaded and processed for one task, so the operator can
// upload from scratch. It can't be undone, so it takes two confirmations: one
// listing what goes, then typing the task number.
const DeleteTaskImagerySection = ({
  projectSlug,
  projectId,
  taskId,
  taskIndex,
}: IDeleteTaskImagerySectionProps) => {
  const queryClient = useQueryClient();
  const { data: projectData }: any = useGetProjectsDetailQuery(projectSlug);
  const { data: userDetails }: any = useGetUserDetailsQuery();

  const isAuthor =
    !!projectData?.author_id && !!userDetails?.id && projectData.author_id === userDetails.id;
  const canDelete = isAuthor || !!userDetails?.is_superuser;

  const [step, setStep] = useState<"closed" | "warning" | "type-to-confirm">("closed");
  const [typedIndex, setTypedIndex] = useState("");

  const close = () => {
    setStep("closed");
    setTypedIndex("");
  };

  const { mutate: deleteImagery, isPending } = useMutation({
    mutationFn: () => deleteTaskImagery(projectId, taskId),
    onSuccess: () => {
      toast.info(m.drone_task_delete_imagery_started());
      queryClient.invalidateQueries({ queryKey: ["task-assets-info"] });
      queryClient.invalidateQueries({ queryKey: ["project-task-states"] });
      queryClient.invalidateQueries({ queryKey: ["individual-task"] });
      queryClient.invalidateQueries({ queryKey: ["projectReview", projectId] });
      close();
    },
    onError: (err: any) => {
      toast.error(
        err?.response?.data?.detail || err?.message || m.drone_task_delete_imagery_error(),
      );
    },
  });

  if (!canDelete || !projectId || !taskId || !taskIndex) return null;

  const typedMatches = typedIndex.trim() === taskIndex;

  return (
    <>
      <div className="naxatw-mt-4 naxatw-rounded-lg naxatw-border naxatw-border-red naxatw-bg-redlight naxatw-p-4">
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
            <Button
              variant="outline"
              className="naxatw-mt-3 naxatw-w-full naxatw-border-red naxatw-bg-white naxatw-text-red hover:naxatw-bg-redlight disabled:naxatw-cursor-not-allowed disabled:naxatw-opacity-60"
              onClick={() => setStep("warning")}
              disabled={isPending}
            >
              {m.drone_task_delete_imagery_button()}
            </Button>
          </div>
        </div>
      </div>

      <Modal
        show={step === "warning"}
        title={m.drone_task_delete_imagery_warning_title()}
        onClose={close}
        zIndex={111111}
      >
        <div className="naxatw-flex naxatw-flex-col naxatw-gap-3">
          <p className="naxatw-text-sm naxatw-text-[#212121]">
            {m.drone_task_delete_imagery_warning_intro()}
          </p>
          <ul className="naxatw-list-disc naxatw-pl-5 naxatw-text-sm naxatw-text-[#212121]">
            <li>{m.drone_task_delete_imagery_warning_images()}</li>
            <li>{m.drone_task_delete_imagery_warning_outputs()}</li>
            <li>{m.drone_task_delete_imagery_warning_processing()}</li>
            <li>{m.drone_task_delete_imagery_warning_state()}</li>
          </ul>
          <p className="naxatw-text-sm naxatw-font-semibold naxatw-text-red">
            {m.drone_task_delete_imagery_cannot_undo()}
          </p>
          <div className="naxatw-flex naxatw-justify-end naxatw-gap-3 naxatw-pt-2">
            <Button onClick={close}>{m.common_cancel()}</Button>
            <Button
              className="naxatw-bg-red naxatw-text-white"
              onClick={() => setStep("type-to-confirm")}
            >
              {m.common_continue()}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        show={step === "type-to-confirm"}
        title={m.drone_task_delete_imagery_confirm_title()}
        onClose={() => !isPending && close()}
        zIndex={111111}
      >
        <div className="naxatw-flex naxatw-flex-col naxatw-gap-3">
          <label
            htmlFor="delete-task-imagery-confirm"
            className="naxatw-text-sm naxatw-text-[#212121]"
          >
            {m.drone_task_delete_imagery_confirm_prompt({ index: taskIndex })}
          </label>
          <Input
            id="delete-task-imagery-confirm"
            value={typedIndex}
            placeholder={taskIndex}
            autoComplete="off"
            onChange={(e) => setTypedIndex(e.target.value)}
            disabled={isPending}
          />
          <div className="naxatw-flex naxatw-justify-end naxatw-gap-3 naxatw-pt-2">
            <Button onClick={close} disabled={isPending}>
              {m.common_cancel()}
            </Button>
            <Button
              className="naxatw-bg-red naxatw-text-white disabled:naxatw-cursor-not-allowed disabled:naxatw-opacity-60"
              onClick={() => deleteImagery()}
              disabled={!typedMatches || isPending}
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
