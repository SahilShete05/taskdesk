package dev.taskdesk.mobile.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.EnvMap
import dev.taskdesk.mobile.tr

@Composable
internal fun EnvMapView(
    devices: List<EnvMap.EnvDevice>, selected: String?, onSelect: (String) -> Unit,
    modifier: Modifier = Modifier, full: Boolean = false, onExpand: (() -> Unit)? = null,
) {
    val p = LocalPalette.current
    val density = LocalDensity.current.density
    val shape = RoundedCornerShape(12.dp)
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val width = maxWidth.value.toDouble()
        val toolbarHeight = 48.dp
        val height = if (full) (maxHeight - toolbarHeight).value.toDouble() else 0.0
        val wide = width >= 600
        val layout = remember(devices, wide) { EnvMap.layoutMap(devices, wide) }
        val fit = EnvMap.fitView(width, height, layout.w, layout.h, full)
        var transform by remember { mutableStateOf<EnvMap.View?>(null) }
        val view = transform ?: fit.view
        val transformGestures = if (full) Modifier.pointerInput(fit, density) {
            detectTransformGestures { centroid, pan, zoom, _ ->
                val base = transform ?: fit.view
                val at = EnvMap.Pt(centroid.x.toDouble() / density, centroid.y.toDouble() / density)
                val next = EnvMap.zoomAt(base, zoom.toDouble(), at)
                transform = next.copy(x = next.x + pan.x / density, y = next.y + pan.y / density)
            }
        } else Modifier
        Column(Modifier.fillMaxWidth().clip(shape).background(p.surface).border(1.dp, p.line, shape)) {
            Row(
                Modifier.fillMaxWidth().height(toolbarHeight).padding(horizontal = 6.dp),
                horizontalArrangement = Arrangement.End,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                val center = EnvMap.Pt(width / 2, fit.h / 2)
                IconButton(onClick = { transform = EnvMap.zoomAt(view, 1 / 1.2, center) }) {
                    Icon(Glyphs.Minus, tr("Zoom out"), tint = p.ink)
                }
                IconButton(onClick = { transform = EnvMap.zoomAt(view, 1.2, center) }) {
                    Icon(Icons.Filled.Add, tr("Zoom in"), tint = p.ink)
                }
                TextButton(onClick = { transform = null }) { Text(tr("Fit"), color = p.ink) }
                onExpand?.let { TextButton(onClick = it) { Text(tr("Full size"), color = p.ink) } }
            }
            Box(Modifier.fillMaxWidth().height(fit.h.dp).clip(RoundedCornerShape(0.dp)).then(transformGestures)) {
                Canvas(Modifier.matchParentSize()) {
                    val spacing = 22.dp.toPx()
                    var y = 8.dp.toPx()
                    while (y < size.height) {
                        var x = 8.dp.toPx()
                        while (x < size.width) {
                            drawCircle(p.inkFaint.copy(alpha = 0.35f), 1.dp.toPx(), Offset(x, y))
                            x += spacing
                        }
                        y += spacing
                    }
                }
                Box(
                    Modifier.wrapContentSize(Alignment.TopStart, unbounded = true).requiredSize(layout.w.dp, layout.h.dp)
                        .graphicsLayer {
                            transformOrigin = TransformOrigin(0f, 0f)
                            scaleX = view.s.toFloat()
                            scaleY = view.s.toFloat()
                            translationX = (view.x * density).toFloat()
                            translationY = (view.y * density).toFloat()
                        },
                ) {
                    Canvas(Modifier.matchParentSize()) {
                        val area = layout.area
                        drawRoundRect(p.info.copy(alpha = 0.13f).compositeOver(p.surface), Offset(area.x.dp.toPx(), area.y.dp.toPx()),
                            Size(area.w.dp.toPx(), area.h.dp.toPx()), CornerRadius(area.r.dp.toPx()))
                        for (line in layout.lines) {
                            drawLine(if (line.state == "working") p.live else p.inkFaint,
                                Offset(line.x1.dp.toPx(), line.y1.dp.toPx()), Offset(line.x2.dp.toPx(), line.y2.dp.toPx()),
                                strokeWidth = 1.5.dp.toPx(),
                                pathEffect = if (line.state == "offline") PathEffect.dashPathEffect(floatArrayOf(5.dp.toPx(), 5.dp.toPx())) else null)
                        }
                    }
                    Row(
                        Modifier.offset(layout.label.x.dp, layout.label.y.dp),
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(Glyphs.Shield, contentDescription = null, modifier = Modifier.size(IconSize.inline), tint = p.info)
                        Text(tr("Taskdesk network"), color = p.info, style = MaterialTheme.typography.labelMedium)
                    }
                    for (pill in layout.pills) {
                        Text("SSH", Modifier.offset((pill.x - 15).dp, (pill.y - 9).dp).background(p.surface, shape).padding(horizontal = 4.dp),
                            color = p.inkMuted, style = MaterialTheme.typography.labelSmall)
                    }
                    for (device in devices) {
                        val point = layout.nodes[device.id] ?: continue
                        val card = RoundedCornerShape(9.dp)
                        Box(
                            Modifier.offset((point.x - layout.cardW / 2).dp, (point.y - layout.cardH / 2).dp)
                                .size(layout.cardW.dp, layout.cardH.dp),
                        ) {
                            val isSelected = device.id == selected
                            val offline = device.state == "offline"
                            val name = if (device.me) tr("This device") else device.name
                            Row(
                                Modifier.fillMaxSize().clip(card).background(if (offline) p.bg.copy(alpha = 0.75f).compositeOver(p.info.copy(alpha = 0.13f).compositeOver(p.surface)) else p.bg)
                                    .drawBehind {
                                        drawRoundRect(
                                            if (isSelected) p.ink else if (offline) p.inkFaint else p.line,
                                            cornerRadius = CornerRadius(9.dp.toPx()),
                                            style = Stroke(
                                                width = (if (isSelected) 2 else 1).dp.toPx(),
                                                pathEffect = if (offline && !isSelected) {
                                                    PathEffect.dashPathEffect(floatArrayOf(5.dp.toPx(), 4.dp.toPx()))
                                                } else null,
                                            ),
                                        )
                                    }
                                    .clickable { onSelect(device.id) }
                                    .semantics {
                                        contentDescription = name
                                        this.selected = isSelected
                                    }
                                    .padding(horizontal = 8.dp),
                                horizontalArrangement = Arrangement.spacedBy(7.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                val icon = when (device.kind) {
                                    "server" -> Glyphs.Server
                                    "phone" -> Glyphs.Phone
                                    "ssh" -> Glyphs.Terminal
                                    else -> Glyphs.Laptop
                                }
                                Box(
                                    Modifier.size(32.dp).background(if (device.me) p.ink else p.surfaceStrong, card),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Icon(icon, null, Modifier.size(IconSize.row), tint = if (device.me) p.onInk else p.inkMuted)
                                }
                                EnvDeviceLabel(device, inMap = true, compact = !wide)
                            }
                            if (device.isDefault) {
                                Box(
                                    Modifier.align(Alignment.TopEnd).offset(x = (-7).dp, y = (-7).dp)
                                        .size(18.dp).background(p.ink, CircleShape),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Icon(Icons.Filled.Check, tr("New chats run here"), Modifier.size(IconSize.inline), tint = p.onInk)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun EnvDeviceLabel(device: EnvMap.EnvDevice, inMap: Boolean = false, compact: Boolean = false) {
    val p = LocalPalette.current
    val state = when (device.state) {
        "working" -> when {
            compact && device.tasks == 1 -> tr("1 chat")
            compact -> tr("{n} chats", "n" to device.tasks)
            device.tasks == 1 -> tr("Working · 1 chat")
            else -> tr("Working · {n} chats", "n" to device.tasks)
        }
        "online" -> tr("Online")
        "offline" -> tr("Offline")
        else -> null
    }
    Column {
        Text(if (device.me) tr("This device") else device.name, color = p.ink,
            style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        val sub = if (device.me) device.netName ?: device.name else state
        if (sub != null) Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
            val working = !device.me && device.state == "working"
            if (inMap && working) Dot(DotTone.ok, PartSize.sm)
            Text(sub, color = if (working) p.live else p.inkFaint,
                style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (!inMap) (device.ssh ?: device.host)?.let {
            Text(it, color = p.inkFaint, style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}
