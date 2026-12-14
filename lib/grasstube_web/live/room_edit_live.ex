defmodule GrasstubeWeb.RoomEditLive do
  use GrasstubeWeb, :live_view

  alias Grasstube.{Room, Repo, User, ProcessRegistry, VideoAgent, RoomMod, RoomAgent}

  def render(assigns) do
    ~H"""
    <h1>{@room.title}</h1>

    <fieldset class="settings-group">
      <legend>Settings</legend>
      <form phx-submit="save">
        <div>
          <label>
            <span>Password</span>
            <input name="password" type="text" value={@room.password} autocomplete="off" />
          </label>
        </div>
        <label class="check">
          <input name="public_controls" type="checkbox" checked={@room.public_controls} />
          Public controls
        </label>
        <label class="check">
          <input name="autopause" type="checkbox" checked={@room.autopause} /> Autopause
        </label>
        <div>
          <label>
            <span>Media directories</span>
            <textarea name="media_directories">{(@room.media_directories || []) |> Enum.join("\n")}</textarea>
          </label>
        </div>
        <p class="hint">One a line.</p>
        <button class="primary">Save</button>
      </form>
    </fieldset>

    <fieldset class="settings-group">
      <legend>Operators</legend>
      <ul :if={@room.mods != []} class="mods">
        <li :for={u <- @room.mods}>
          <span>{u.username}</span>
          <button
            class="icon close"
            phx-click="mod_remove"
            phx-value-id={u.id}
            aria-label={"Remove #{u.username}"}
          >
          </button>
        </li>
      </ul>
      <p :if={@room.mods == []} class="muted">No operators yet.</p>
      <form phx-submit="mod_add" class="inline-form">
        <input
          name="username"
          aria-label="Username"
          placeholder="Username"
          autocomplete="off"
          required
        />
        <button class="primary">Add operator</button>
      </form>
    </fieldset>

    <button
      class={["danger", @armed && "armed"]}
      phx-click={if @armed, do: "delete", else: "arm_delete"}
      phx-blur="disarm_delete"
    >
      {if @armed, do: "Click again to delete this room", else: "Delete room"}
    </button>
    """
  end

  def mount(%{"title" => title}, _session, socket) do
    room = Repo.get_by(Room, title: title) |> Repo.preload(:mods)

    if socket.assigns.current_scope.user.id != room.user_id do
      {:ok, socket |> put_flash(:error, "You can't edit this room!") |> push_navigate(to: ~p"/")}
    else
      {:ok, assign(socket, room: room, armed: false)}
    end
  end

  def handle_event(
        "save",
        %{"password" => password, "media_directories" => media_directories} = params,
        socket
      ) do
    public_controls = params |> Map.get("public_controls") |> Kernel.==("on")
    autopause = params |> Map.get("autopause") |> Kernel.==("on")

    media_directories =
      media_directories
      |> String.trim()
      |> String.split("\n")
      |> Enum.filter(&(String.length(&1) > 0))

    {:ok, room} =
      Repo.transact(fn ->
        Repo.reload(socket.assigns.room)
        |> Ecto.Changeset.change(%{
          password: password,
          media_directories: media_directories,
          public_controls: public_controls,
          autopause: autopause
        })
        |> Repo.update()
      end)

    room = Repo.preload(room, :mods, force: true)

    ProcessRegistry.lookup(room.id, VideoAgent)
    |> VideoAgent.set_autopause(autopause)

    ProcessRegistry.lookup(room.id, RoomAgent)
    |> RoomAgent.reload()

    {:noreply, assign(socket, room: room)}
  end

  def handle_event("mod_add", %{"username" => username}, socket) do
    with %User{} = user <- Repo.get_by(User, username: username) do
      %RoomMod{user_id: user.id, room_id: socket.assigns.room.id}
      |> Repo.insert()

      room = socket.assigns.room |> Repo.preload(:mods, force: true)

      ProcessRegistry.lookup(room.id, RoomAgent)
      |> RoomAgent.reload()

      {:noreply, assign(socket, room: room)}
    else
      _ -> {:noreply, socket}
    end
  end

  def handle_event("mod_remove", %{"id" => id}, socket) do
    Repo.get_by(RoomMod, user_id: id, room_id: socket.assigns.room.id) |> Repo.delete()
    room = Repo.preload(socket.assigns.room, :mods, force: true)

    ProcessRegistry.lookup(room.id, RoomAgent)
    |> RoomAgent.reload()

    {:noreply, assign(socket, room: room)}
  end

  def handle_event("arm_delete", _params, socket), do: {:noreply, assign(socket, armed: true)}
  def handle_event("disarm_delete", _params, socket), do: {:noreply, assign(socket, armed: false)}

  def handle_event("delete", _params, socket) do
    Repo.delete(socket.assigns.room)

    ProcessRegistry.lookup(socket.assigns.room.id, Grasstube.RoomSupervisor)
    |> DynamicSupervisor.stop()

    GrasstubeWeb.IndexLive.update()

    {:noreply, push_navigate(socket, to: ~p"/")}
  end
end
