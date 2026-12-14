defmodule GrasstubeWeb.RoomCreateLive do
  use GrasstubeWeb, :live_view

  alias Grasstube.{Room, Repo}

  def render(assigns) do
    ~H"""
    <h1>New room</h1>
    <.form for={@form} id="room_form" phx-submit="create">
      <.input
        field={@form[:title]}
        type="text"
        label="Title"
        spellcheck="false"
        required
        phx-mounted={JS.focus()}
      />
      <.input
        field={@form[:password]}
        type="text"
        label="Password"
        spellcheck="false"
        autocomplete="off"
      />
      <p class="hint">Optional: leave empty for an open room.</p>

      <.button class="primary" phx-disable-with="Creating room...">Create room</.button>
    </.form>
    """
  end

  def mount(_, _session, socket) do
    form = Room.changeset(%Room{}, %{}) |> to_form
    socket = assign(socket, form: form)
    {:ok, socket}
  end

  def handle_event("create", %{"room" => params}, socket) do
    Room.changeset(%Room{user_id: socket.assigns.current_scope.user.id}, params)
    |> Repo.insert()
    |> case do
      {:ok, room} ->
        Grasstube.ProcessRegistry.start_room(room)
        GrasstubeWeb.IndexLive.update()
        {:noreply, socket |> push_navigate(to: ~p"/room/#{room.title}")}

      {:error, changeset} ->
        {:noreply, assign(socket, form: to_form(changeset))}
    end
  end
end
