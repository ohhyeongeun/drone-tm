"""Deleting all of a task's imagery so it can be uploaded from scratch."""

import uuid

import pytest
from app.arq import tasks as arq_tasks
from app.arq.tasks import get_redis_pool
from app.config import settings
from app.db.enums import UserRole
from app.images.image_logic import check_duplicate_image
from app.projects import project_logic
from app.s3 import check_file_exists
from app.users.user_deps import login_dependency, login_required
from app.users.user_schemas import AuthUser
from arq import Retry
from shapely import wkb as wkblib
from shapely.geometry import box

from tests.test_batch_delete import _upload_test_object


async def _add_task(db, project_id, user_id, state=None, index=1) -> uuid.UUID:
    task_id = uuid.uuid4()
    async with db.cursor() as cur:
        await cur.execute(
            "INSERT INTO tasks (id, project_id, project_task_index, outline) VALUES (%s, %s, %s, %s)",
            (task_id, project_id, index, wkblib.dumps(box(0, 0, 1, 1), hex=True)),
        )
        if state:
            await cur.execute(
                """
                INSERT INTO task_events
                    (event_id, project_id, task_id, user_id, state, comment, updated_at, created_at)
                VALUES (gen_random_uuid(), %s, %s, %s, %s, 'test', NOW(), NOW())
                """,
                (project_id, task_id, user_id, state),
            )
    await db.commit()
    return task_id


async def _add_image(
    db, project_id, user_id, name, *, status="assigned", task_id=None, md5=None
) -> tuple[str, str]:
    """Insert an image with a real S3 object. Returns (s3_key, md5)."""
    md5 = md5 or uuid.uuid4().hex
    key = f"projects/{project_id}/user-uploads/{uuid.uuid4()}/{name}.jpg"
    _upload_test_object(key, name.encode())
    async with db.cursor() as cur:
        await cur.execute(
            """
            INSERT INTO project_images
                (id, project_id, filename, s3_key, hash_md5, status, uploaded_by, task_id)
            VALUES (gen_random_uuid(), %s, %s, %s, %s, %s, %s, %s)
            """,
            (project_id, f"{name}.jpg", key, md5, status, user_id, task_id),
        )
    await db.commit()
    return key, md5


def _add_task_object(project_id, task_id, path) -> str:
    """Put an object in a task's S3 folder, such as ODM output."""
    key = f"projects/{project_id}/{task_id}/{path}"
    _upload_test_object(key, path.encode())
    return key


async def _set_odm_run(db, task_id, odm_uuid) -> None:
    """Mark the task as holding ODM output and an ODM run."""
    async with db.cursor() as cur:
        await cur.execute(
            "UPDATE tasks SET assets_url = 'odm/', odm_task_uuid = %s WHERE id = %s",
            (odm_uuid, task_id),
        )
    await db.commit()


async def _odm_fields(db, task_id):
    async with db.cursor() as cur:
        await cur.execute(
            "SELECT assets_url, odm_task_uuid FROM tasks WHERE id = %s", (task_id,)
        )
        row = await cur.fetchone()
    await db.commit()
    return row


async def _state_and_filenames(db, project_id, task_id):
    async with db.cursor() as cur:
        await cur.execute(
            "SELECT state::text FROM task_events WHERE task_id = %s ORDER BY created_at DESC LIMIT 1",
            (task_id,),
        )
        state = await cur.fetchone()
        await cur.execute(
            "SELECT filename FROM project_images WHERE project_id = %s", (project_id,)
        )
        names = {row[0] for row in await cur.fetchall()}
    await db.commit()
    return state and state[0], names


@pytest.mark.asyncio
async def test_job_deletes_only_this_tasks_images(
    db, arq_test_ctx, create_test_project, auth_user
):
    pid, uid = uuid.UUID(create_test_project), auth_user.id
    task = await _add_task(db, pid, uid, "READY_FOR_PROCESSING")
    other = await _add_task(db, pid, uid, "HAS_IMAGERY", index=2)
    key, md5 = await _add_image(db, pid, uid, "mine", task_id=task)
    await _add_image(db, pid, uid, "tail", task_id=task, status="rejected")
    await _add_image(db, pid, uid, "copy", status="duplicate", md5=md5)
    other_key, _ = await _add_image(db, pid, uid, "other", task_id=other)
    await _add_image(db, pid, uid, "unmatched", status="unmatched")

    ortho = _add_task_object(pid, task, "odm/odm_orthophoto/odm_orthophoto.tif")
    leftover = _add_task_object(pid, task, "images/abcd1234_lost.jpg")
    other_ortho = _add_task_object(pid, other, "odm/odm_orthophoto/odm_orthophoto.tif")
    await _set_odm_run(db, task, str(uuid.uuid4()))

    result = await arq_tasks.delete_task_images(arq_test_ctx, str(pid), str(task))

    state, names = await _state_and_filenames(db, pid, task)
    assert state == "FULLY_FLOWN"
    assert names == {"other.jpg", "unmatched.jpg"}
    assert not check_file_exists(settings.S3_BUCKET_NAME, key)
    assert check_file_exists(settings.S3_BUCKET_NAME, other_key)
    # ODM output and stray processing copies go with the images.
    assert not check_file_exists(settings.S3_BUCKET_NAME, ortho)
    assert not check_file_exists(settings.S3_BUCKET_NAME, leftover)
    assert check_file_exists(settings.S3_BUCKET_NAME, other_ortho)
    assert await _odm_fields(db, task) == (None, None)
    assert result["deleted_output_count"] == 2
    # The same photo can be uploaded again without being flagged as a duplicate.
    assert await check_duplicate_image(db, pid, md5) is None


@pytest.mark.asyncio
async def test_job_deletes_while_processing(
    db, arq_test_ctx, create_test_project, auth_user
):
    pid, uid = uuid.UUID(create_test_project), auth_user.id
    task = await _add_task(db, pid, uid, "IMAGE_PROCESSING_STARTED")
    await _add_image(db, pid, uid, "mine", task_id=task)
    await _set_odm_run(db, task, str(uuid.uuid4()))

    await arq_tasks.delete_task_images(arq_test_ctx, str(pid), str(task))

    assert await _state_and_filenames(db, pid, task) == ("FULLY_FLOWN", set())
    assert await _odm_fields(db, task) == (None, None)

    # Output of the cancelled-out run landing late doesn't finish the task.
    _add_task_object(pid, task, "odm/odm_orthophoto/odm_orthophoto.tif")
    reconciled = await project_logic.reconcile_finished_task_odm_outputs(db, pid)
    assert reconciled["reconciled"] == 0
    assert (await _state_and_filenames(db, pid, task))[0] == "FULLY_FLOWN"


@pytest.mark.asyncio
async def test_job_waits_for_running_transfer(
    db, arq_test_ctx, arq_test_redis, create_test_project, auth_user
):
    pid, uid = uuid.UUID(create_test_project), auth_user.id
    task = await _add_task(db, pid, uid, "READY_FOR_PROCESSING")
    await _add_image(db, pid, uid, "mine", task_id=task)
    lock_key = f"lock:move-task:{task}"
    await arq_test_redis.set(lock_key, "the-move")

    with pytest.raises(Retry):
        await arq_tasks.delete_task_images(arq_test_ctx, str(pid), str(task))

    assert await arq_test_redis.get(lock_key) == b"the-move"
    assert await _state_and_filenames(db, pid, task) == (
        "READY_FOR_PROCESSING",
        {"mine.jpg"},
    )


@pytest.mark.asyncio
async def test_job_retries_when_storage_delete_fails(
    db, arq_test_ctx, create_test_project, auth_user, monkeypatch
):
    pid, uid = uuid.UUID(create_test_project), auth_user.id
    task = await _add_task(db, pid, uid, "HAS_IMAGERY")
    await _add_image(db, pid, uid, "mine", task_id=task)

    with monkeypatch.context() as patch:
        patch.setattr(
            "app.images.image_classification.delete_objects",
            lambda _bucket, keys: set(keys),
        )
        with pytest.raises(Retry):
            await arq_tasks.delete_task_images(arq_test_ctx, str(pid), str(task))
    assert await _state_and_filenames(db, pid, task) == ("FULLY_FLOWN", {"mine.jpg"})

    await arq_tasks.delete_task_images(arq_test_ctx, str(pid), str(task))
    assert await _state_and_filenames(db, pid, task) == ("FULLY_FLOWN", set())


@pytest.mark.asyncio
async def test_route_queues_once(
    app, client, db, arq_test_redis, create_test_project, auth_user
):
    app.dependency_overrides[get_redis_pool] = lambda: arq_test_redis
    task = await _add_task(db, create_test_project, auth_user.id, "HAS_IMAGERY")
    url = f"/api/projects/{create_test_project}/tasks/{task}/imagery/"

    assert (await client.delete(url)).status_code == 202
    assert (await client.delete(url)).status_code == 409


@pytest.mark.asyncio
async def test_route_accepts_processing_and_rejects_unknown_tasks(
    app, client, db, arq_test_redis, create_test_project, auth_user
):
    app.dependency_overrides[get_redis_pool] = lambda: arq_test_redis
    task = await _add_task(
        db, create_test_project, auth_user.id, "IMAGE_PROCESSING_STARTED"
    )
    base = f"/api/projects/{create_test_project}/tasks"

    assert (await client.delete(f"{base}/{task}/imagery/")).status_code == 202
    assert (await client.delete(f"{base}/{uuid.uuid4()}/imagery/")).status_code == 404


def _as_user(app, user_id, *, is_superuser):
    user = AuthUser(
        id=user_id,
        email="someone@hotosm.org",
        name="someone",
        profile_img="",
        role=UserRole.PROJECT_CREATOR.name,
        is_superuser=is_superuser,
    )
    app.dependency_overrides[login_dependency] = lambda: user
    app.dependency_overrides[login_required] = lambda: user


@pytest.mark.asyncio
@pytest.mark.parametrize("as_creator", [True, False])
async def test_route_allowed_for_creator_and_superuser(
    app, client, db, arq_test_redis, create_test_project, auth_user, as_creator
):
    app.dependency_overrides[get_redis_pool] = lambda: arq_test_redis
    task = await _add_task(db, create_test_project, auth_user.id, "HAS_IMAGERY")
    if as_creator:
        # The project's creator, without superuser rights.
        _as_user(app, auth_user.id, is_superuser=False)
    else:
        # A superuser who didn't create the project.
        _as_user(app, "999000111222333555", is_superuser=True)

    response = await client.delete(
        f"/api/projects/{create_test_project}/tasks/{task}/imagery/"
    )

    assert response.status_code == 202


@pytest.mark.asyncio
async def test_route_forbidden_for_other_user(
    app, client, db, create_test_project, auth_user
):
    task = await _add_task(db, create_test_project, auth_user.id, "HAS_IMAGERY")
    app.dependency_overrides[login_dependency] = lambda: AuthUser(
        id="999000111222333444",
        email="someone.else@hotosm.org",
        name="someone else",
        profile_img="",
        role=UserRole.DRONE_PILOT.name,
        is_superuser=False,
    )

    response = await client.delete(
        f"/api/projects/{create_test_project}/tasks/{task}/imagery/"
    )

    assert response.status_code == 403
