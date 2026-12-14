defmodule GrasstubeWeb.UserLive.Settings do
  use GrasstubeWeb, :live_view
  import Ecto.Query, only: [from: 2]

  alias Grasstube.{Accounts, Room, Repo, Emote, ChatAgent, ProcessRegistry}

  @impl true
  def render(assigns) do
    ~H"""
    <fieldset class="settings-group">
      <legend>Password</legend>
      <.form
        for={@password_form}
        id="password_form"
        action={~p"/user/update-password"}
        method="post"
        phx-change="validate_password"
        phx-submit="update_password"
        phx-trigger-action={@trigger_submit}
      >
        <input
          name={@password_form[:username].name}
          type="hidden"
          id="hidden_user_username"
          spellcheck="false"
          value={@current_username}
        />
        <.input
          field={@password_form[:password]}
          type="password"
          label="New password"
          autocomplete="new-password"
          spellcheck="false"
          required
        />
        <.input
          field={@password_form[:password_confirmation]}
          type="password"
          label="Confirm new password"
          autocomplete="new-password"
          spellcheck="false"
        />
        <.button class="primary" phx-disable-with="Saving...">Save</.button>
      </.form>
    </fieldset>

    <fieldset class="settings-group">
      <legend>Rooms</legend>
      <ul class="rooms">
        <li :for={r <- @rooms}>
          <.link navigate={~p"/room/#{r.title}"}>{r.title}</.link>
          <.link navigate={~p"/room/#{r.title}/edit"} class="muted">edit</.link>
        </li>
      </ul>
    </fieldset>

    <fieldset class="settings-group">
      <legend>Emotes</legend>
      <form id="emote-form" phx-change="emote_validate" phx-submit="emote_add">
        <div>
          <label><span>Name</span> <input name="name" autocomplete="off" required /></label>
        </div>

        <div class="file">
          <label for={@uploads.emote.ref}>Image</label>
          <.live_file_input upload={@uploads.emote} phx-drop-target={@uploads.emote.ref} />
        </div>

        <article :for={entry <- @uploads.emote.entries} class="upload-entry">
          <.live_img_preview entry={entry} />
          <div>
            <progress value={entry.progress} max="100">{entry.progress}% </progress>
            <button
              type="button"
              class="icon close"
              phx-click="cancel-upload"
              phx-value-ref={entry.ref}
              aria-label="Cancel upload"
            >
            </button>
          </div>
        </article>

        <button class="primary">Add emote</button>
      </form>

      <table :if={@emotes != []} class="emotelist">
        <thead>
          <tr>
            <th><span class="sr-only">Image</span></th>
            <th>Name</th>
            <th>Keybind</th>
            <th><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          <tr :for={e <- @emotes}>
            <td class="picture"><img src={~p"/emotes/#{to_string(e.id) <> ".png"}"} alt="" /></td>
            <td class="name" data-label="Name">{e.name}</td>
            <td data-label="Keybind">
              <form phx-submit="emote_save_keybind" class="inline">
                <input type="hidden" name="emote-id" value={e.id} />
                <input
                  type="text"
                  name="key"
                  value={e.keybind || ""}
                  placeholder="none"
                  aria-label={"Keybind for #{e.name}"}
                  autocomplete="off"
                />
                <button class="text">Save</button>
              </form>
            </td>
            <td class="actions">
              <button
                class={["danger", @armed == e.id && "armed"]}
                phx-click={if @armed == e.id, do: "emote_delete", else: "emote_arm"}
                phx-blur="emote_disarm"
                phx-value-id={e.id}
              >
                {if @armed == e.id, do: "Click again to delete this emote", else: "Delete"}
              </button>
            </td>
          </tr>
        </tbody>
      </table>
      <p :if={@emotes == []} class="muted">No emotes yet.</p>
    </fieldset>
    """
  end

  @impl true
  def mount(_params, _session, socket) do
    user = socket.assigns.current_scope.user
    password_changeset = Accounts.change_user_password(user, %{}, hash_password: false)

    rooms =
      from(r in Room, where: r.user_id == ^user.id)
      |> Repo.all()
      |> Enum.sort_by(& &1.inserted_at)

    emotes =
      from(e in Emote, where: e.user_id == ^user.id)
      |> Repo.all()
      |> Enum.sort_by(& &1.inserted_at, :desc)

    socket =
      socket
      |> assign(user: user)
      |> assign(current_username: user.username)
      |> assign(password_form: to_form(password_changeset))
      |> assign(trigger_submit: false)
      |> assign(rooms: rooms)
      |> assign(emotes: emotes)
      |> assign(armed: nil)
      |> allow_upload(:emote, accept: ~w(.jpg .jpeg .png .webp .gif), max_entries: 1)

    {:ok, socket}
  end

  defp update_emotes(socket) do
    emotes =
      from(e in Emote, where: e.user_id == ^socket.assigns.current_scope.user.id)
      |> Repo.all()
      |> Enum.sort_by(& &1.inserted_at, :desc)

    from(r in Room, where: r.user_id == ^socket.assigns.current_scope.user.id)
    |> Repo.all()
    |> Enum.each(fn room ->
      ProcessRegistry.lookup(room.id, ChatAgent)
      |> ChatAgent.update_emotes(emotes)
    end)

    emotes
  end

  @impl true
  def handle_event("validate_password", params, socket) do
    %{"user" => user_params} = params

    password_form =
      socket.assigns.current_scope.user
      |> Accounts.change_user_password(user_params, hash_password: false)
      |> Map.put(:action, :validate)
      |> to_form()

    {:noreply, assign(socket, password_form: password_form)}
  end

  @impl true
  def handle_event("update_password", params, socket) do
    %{"user" => user_params} = params
    user = socket.assigns.current_scope.user

    case Accounts.change_user_password(user, user_params) do
      %{valid?: true} = changeset ->
        {:noreply, assign(socket, trigger_submit: true, password_form: to_form(changeset))}

      changeset ->
        {:noreply, assign(socket, password_form: to_form(changeset, action: :insert))}
    end
  end

  def handle_event("emote_validate", _params, socket) do
    {:noreply, socket}
  end

  def handle_event("emote_add", %{"name" => name}, socket) do
    consume_uploaded_entries(socket, :emote, fn %{path: path}, _entry ->
      Repo.transact(fn ->
        {:ok, emote} =
          %Emote{name: name, user_id: socket.assigns.current_scope.user.id}
          |> Repo.insert()

        dest =
          Path.join(Application.app_dir(:grasstube, "priv/static/emotes"), "#{emote.id}.png")

        case File.cp(path, dest) do
          :ok ->
            {:ok, emote}

          err ->
            {:error, err}
        end
      end)
    end)

    emotes = update_emotes(socket)

    {:noreply, assign(socket, emotes: emotes)}
  end

  def handle_event("emote_arm", %{"id" => id}, socket) do
    {:noreply, assign(socket, armed: String.to_integer(id))}
  end

  def handle_event("emote_disarm", _params, socket) do
    {:noreply, assign(socket, armed: nil)}
  end

  def handle_event("emote_delete", %{"id" => id}, socket) do
    with %Emote{} = emote <- Repo.get(Emote, id),
         true <- emote.user_id == socket.assigns.current_scope.user.id do
      Repo.delete(emote)

      Path.join(Application.app_dir(:grasstube, "priv/static/emotes"), "#{emote.id}.png")
      |> File.rm()

      emotes = update_emotes(socket)

      {:noreply, assign(socket, emotes: emotes)}
    else
      _ ->
        {:noreply, socket}
    end
  end

  def handle_event("emote_save_keybind", %{"emote-id" => id, "key" => key}, socket) do
    with %Emote{} = emote <- Repo.get(Emote, id),
         true <- emote.user_id == socket.assigns.current_scope.user.id do
      emote
      |> Ecto.Changeset.change(%{keybind: key})
      |> Repo.update()

      emotes = update_emotes(socket)
      {:noreply, assign(socket, emotes: emotes)}
    else
      _ -> {:noreply, socket}
    end
  end
end
