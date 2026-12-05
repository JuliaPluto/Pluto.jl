### A Pluto.jl notebook ###
# v0.20.0

using Markdown
using InteractiveUtils

# ╔═╡ 5c701100-0000-4000-8000-000000000001
HTML("""
<style>.sf-wide { width: 3000px !important; }</style>
<div class="markdown" id="sf-box" style="height: 120px">
    <div id="sf-middle">
        <div id="sf-leaf" style="width: 50px; height: 20px">leaf</div>
    </div>
    <details id="sf-details-elsewhere"><summary>more</summary>text</details>
</div>
""")

# ╔═╡ 5c701100-0000-4000-8000-000000000002
HTML("""
<div class="markdown" id="sf-details-box" style="height: 120px">
    <details id="sf-details"><summary>wide</summary><div style="width: 3000px; height: 20px">hidden wide content</div></details>
</div>
""")

# ╔═╡ 5c701100-0000-4000-8000-000000000003
HTML("""
<div class="markdown" id="sf-own-box" tabindex="-1" style="height: 40px">
    <div id="sf-own-leaf" style="width: 50px; height: 20px">own tabindex</div>
</div>
<div class="markdown" id="sf-changed-box" style="height: 40px">
    <div id="sf-changed-leaf" style="width: 50px; height: 20px">tabindex changed later</div>
</div>
""")

# ╔═╡ 5c701100-0000-4000-8000-000000000004
HTML("""
<div class="markdown" id="sf-transition-box" style="height: 40px">
    <div id="sf-transition-leaf" style="width: 50px; height: 20px; transition: width 100ms linear 700ms">transition</div>
</div>
""")

# ╔═╡ 5c701100-0000-4000-8000-000000000005
HTML("""
<div class="markdown" id="sf-nested-box" style="width: 150px; height: 80px">
    <table class="pluto-table"><tbody><tr>
        <td id="sf-nested-cell"><div id="sf-nested-leaf" style="width: 50px; height: 20px">nested</div></td>
    </tr></tbody></table>
</div>
""")

# ╔═╡ 5c701100-0000-4000-8000-000000000006
HTML(
    "<table class='pluto-table' id='sf-large'><tbody>" *
    join(
        (
            "<tr>" * join(("<td><div style='width: 40px; height: 20px'>$r.$c</div></td>" for c in 1:5)) * "</tr>" for
            r in 1:1000
        ),
    ) *
    "</tbody></table>",
)

# ╔═╡ 5c701100-0000-4000-8000-000000000007
HTML("""
<div class="markdown" id="sf-font-box" style="width: 300px; height: 40px">
    <div style="font-family: sf-font, serif; font-size: 20px; white-space: nowrap">$("i"^40)</div>
</div>
""")

# ╔═╡ 5c701100-0000-4000-8000-000000000008
# Tables of more than 3000 elements, hidden at first, in which only the very last cell is wide.
hidden_table(name) =
    "<table class='pluto-table'><tbody>" *
    "<tr><td><div style='width: 40px'>narrow</div></td></tr>"^1000 *
    "<tr><td id='sf-$name-last'><div style='width: 3000px; height: 20px'>wide</div></td></tr></tbody></table>"

# ╔═╡ 5c701100-0000-4000-8000-000000000009
HTML("""
<div style="height: 40px; overflow: hidden">
    <div id="sf-reveal-fixed" style="display: none">$(hidden_table("fixed"))</div>
</div>
""")

# ╔═╡ 5c701100-0000-4000-8000-000000000010
HTML("""<div id="sf-reveal-grow" style="display: none">$(hidden_table("grow"))</div>""")

# ╔═╡ 5c701100-0000-4000-8000-000000000011
HTML("""
<style>.sf-open + div { display: block !important; }</style>
<span id="sf-reveal-sibling">toggle</span>
<div style="display: none">$(hidden_table("sibling"))</div>
""")

# ╔═╡ Cell order:
# ╠═5c701100-0000-4000-8000-000000000001
# ╠═5c701100-0000-4000-8000-000000000002
# ╠═5c701100-0000-4000-8000-000000000003
# ╠═5c701100-0000-4000-8000-000000000004
# ╠═5c701100-0000-4000-8000-000000000005
# ╠═5c701100-0000-4000-8000-000000000006
# ╠═5c701100-0000-4000-8000-000000000007
# ╠═5c701100-0000-4000-8000-000000000008
# ╠═5c701100-0000-4000-8000-000000000009
# ╠═5c701100-0000-4000-8000-000000000010
# ╠═5c701100-0000-4000-8000-000000000011
